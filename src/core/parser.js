'use strict'

/**
 * Turning a Claude Code .jsonl transcript into a searchable session object.
 *
 * The format is one JSON object per line. Many line types are bookkeeping
 * (api-request, attachment, file-history-snapshot, ...); we read only the
 * handful that carry conversation or title information, and we skip any line
 * that fails to parse rather than giving up on the file.
 */

const { projectLabel, decodeProjectDirName } = require( './paths' )

/** Wrappers Claude Code injects into user messages; not typed by the user. */
const NOISE_TAGS = [
	'system-reminder',
	'ide_opened_file',
	'ide_selection',
	'ide_diagnostics',
	'local-command-caveat',
	'local-command-stdout',
	'local-command-stderr',
	'task-notification',
	'command-message',
	'user-prompt-submit-hook',
]

/** Wrappers whose inner text is genuine user content. */
const UNWRAP_TAGS = [ 'command-name', 'command-args', 'pasted_content' ]

// Claude Code writes attributes on closing tags too (`</pasted_content id="ab">`),
// so the closing side has to allow them as well.
const OPEN = '(?:\\s[^>]*)?>'
const CLOSE = '(?:\\s[^>]*)?>'

const NOISE_RE = new RegExp(
	'<(' + NOISE_TAGS.join( '|' ) + ')' + OPEN + '[\\s\\S]*?<\\/\\1' + CLOSE +
		'|<(?:' + NOISE_TAGS.join( '|' ) + ')(?:\\s[^>]*)?\\/?>',
	'gi'
)
const UNWRAP_RE = new RegExp(
	'<(' + UNWRAP_TAGS.join( '|' ) + ')' + OPEN + '([\\s\\S]*?)<\\/\\1' + CLOSE,
	'gi'
)

/**
 * Remove text Claude Code injected into a user message.
 *
 * @param {string} text
 * @returns {string} The user's own words, or '' if nothing is left.
 */
function stripInjected( text ) {
	if ( typeof text !== 'string' || text === '' ) {
		return ''
	}
	let out = text.replace( NOISE_RE, '' )
	out = out.replace( UNWRAP_RE, ( _m, _tag, inner ) => inner )
	return out.trim()
}

/**
 * @param {unknown} content A message's `content`: a string or a block array.
 * @returns {Array<object>} Normalised block array.
 */
function toBlocks( content ) {
	if ( typeof content === 'string' ) {
		return [ { type: 'text', text: content } ]
	}
	if ( Array.isArray( content ) ) {
		return content.filter( ( b ) => b && typeof b === 'object' )
	}
	return []
}

function parseTimestamp( value ) {
	if ( typeof value !== 'string' ) {
		return 0
	}
	const ms = Date.parse( value )
	return Number.isNaN( ms ) ? 0 : ms
}

/**
 * Read a user line into a message, or null when it carries nothing to show.
 *
 * @param {object} record
 * @returns {object|null}
 */
function readUserRecord( record ) {
	if ( record.isMeta || record.isSidechain ) {
		return null
	}
	const message = record.message
	if ( ! message || typeof message !== 'object' ) {
		return null
	}
	const parts = []
	let hasImage = false
	for ( const block of toBlocks( message.content ) ) {
		if ( block.type === 'image' ) {
			hasImage = true
			continue
		}
		// tool_result blocks arrive as "user" lines; they are tool output, not words.
		if ( block.type !== 'text' ) {
			continue
		}
		const text = stripInjected( block.text )
		if ( text ) {
			parts.push( text )
		}
	}
	if ( ! parts.length ) {
		return null
	}
	const blocks = parts.map( ( text ) => ( { type: 'text', text } ) )
	if ( hasImage ) {
		blocks.push( { type: 'note', text: '[image]' } )
	}
	return {
		role: 'user',
		ts: parseTimestamp( record.timestamp ),
		blocks,
	}
}

/**
 * Read an assistant line into a message.
 *
 * @param {object} record
 * @returns {object|null}
 */
function readAssistantRecord( record ) {
	if ( record.isSidechain ) {
		return null
	}
	const message = record.message
	if ( ! message || typeof message !== 'object' ) {
		return null
	}
	const blocks = []
	for ( const block of toBlocks( message.content ) ) {
		if ( block.type === 'text' && typeof block.text === 'string' && block.text.trim() ) {
			blocks.push( { type: 'text', text: block.text.trim() } )
		} else if ( block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim() ) {
			blocks.push( { type: 'thinking', text: block.thinking.trim() } )
		} else if ( block.type === 'tool_use' ) {
			blocks.push( { type: 'tool', text: typeof block.name === 'string' ? block.name : 'tool' } )
		}
	}
	if ( ! blocks.length ) {
		return null
	}
	return {
		role: 'assistant',
		id: typeof message.id === 'string' ? message.id : null,
		ts: parseTimestamp( record.timestamp ),
		blocks,
	}
}

/**
 * One reply can be written across several lines sharing a message id; a run of
 * those is one message in the transcript.
 *
 * @param {Array<object>} messages
 * @returns {Array<object>}
 */
function mergeAssistantRuns( messages ) {
	const out = []
	for ( const message of messages ) {
		const previous = out[ out.length - 1 ]
		if (
			message.role === 'assistant' &&
			message.id &&
			previous &&
			previous.role === 'assistant' &&
			previous.id === message.id
		) {
			previous.blocks = previous.blocks.concat( message.blocks )
			continue
		}
		out.push( message )
	}
	return out
}

/** The first line of a message, trimmed to a title-ish length. */
function firstLine( text, max = 120 ) {
	const line = String( text ).split( /\r?\n/ ).map( ( l ) => l.trim() ).find( Boolean ) || ''
	return line.length > max ? line.slice( 0, max - 1 ).trimEnd() + '…' : line
}

/**
 * Text of a message as plain words, for searching and for snippets.
 * Thinking and tool markers are shown in the viewer but kept out of the text
 * that search runs over, so results reflect what was actually said.
 *
 * @param {object} message
 * @returns {string}
 */
function messageText( message ) {
	return message.blocks
		.filter( ( b ) => b.type === 'text' )
		.map( ( b ) => b.text )
		.join( '\n\n' )
}

/**
 * Parse a whole transcript.
 *
 * @param {string} text Contents of the .jsonl file.
 * @param {object} meta `{ id, file, projectDirName, mtimeMs }`
 * @returns {object} Session record.
 */
function parseSession( text, meta = {} ) {
	const lines = String( text ).split( '\n' )
	const raw = []
	let aiTitle = ''
	let customTitle = ''
	let summary = ''
	let cwd = ''
	let gitBranch = ''
	let version = ''
	let firstTs = 0
	let lastTs = 0
	let skippedLines = 0

	for ( const line of lines ) {
		const trimmed = line.trim()
		if ( ! trimmed ) {
			continue
		}
		let record
		try {
			record = JSON.parse( trimmed )
		} catch ( err ) {
			skippedLines++
			continue
		}
		if ( ! record || typeof record !== 'object' || Array.isArray( record ) ) {
			skippedLines++
			continue
		}

		if ( typeof record.cwd === 'string' && record.cwd ) {
			cwd = record.cwd
		}
		if ( typeof record.gitBranch === 'string' && record.gitBranch ) {
			gitBranch = record.gitBranch
		}
		if ( typeof record.version === 'string' && record.version ) {
			version = record.version
		}
		const ts = parseTimestamp( record.timestamp )
		if ( ts ) {
			if ( ! firstTs || ts < firstTs ) {
				firstTs = ts
			}
			if ( ts > lastTs ) {
				lastTs = ts
			}
		}

		switch ( record.type ) {
			case 'user': {
				const message = readUserRecord( record )
				if ( message ) {
					raw.push( message )
				}
				break
			}
			case 'assistant': {
				const message = readAssistantRecord( record )
				if ( message ) {
					raw.push( message )
				}
				break
			}
			case 'system': {
				if ( record.subtype === 'compact_boundary' ) {
					raw.push( {
						role: 'notice',
						ts,
						blocks: [ { type: 'note', text: 'Conversation compacted' } ],
					} )
				}
				break
			}
			case 'ai-title':
				if ( typeof record.aiTitle === 'string' ) {
					aiTitle = record.aiTitle.trim()
				}
				break
			case 'custom-title':
				if ( typeof record.customTitle === 'string' ) {
					customTitle = record.customTitle.trim()
				}
				break
			case 'summary':
				// Older Claude Code versions recorded a rolling summary line.
				if ( typeof record.summary === 'string' ) {
					summary = record.summary.trim()
				}
				break
			default:
				break
		}
	}

	const messages = mergeAssistantRuns( raw )
	const firstUser = messages.find( ( m ) => m.role === 'user' )
	const title =
		customTitle ||
		aiTitle ||
		summary ||
		( firstUser ? firstLine( messageText( firstUser ) ) : '' ) ||
		'Untitled session'
	const titleSource = customTitle
		? 'custom'
		: aiTitle
		? 'generated'
		: summary
		? 'summary'
		: firstUser
		? 'first-message'
		: 'none'

	const projectPath = cwd || ( meta.projectDirName ? decodeProjectDirName( meta.projectDirName ) : '' )
	const texts = messages.map( messageText )
	const haystack = ( title + '\n' + texts.join( '\n' ) ).toLowerCase()

	return {
		id: meta.id || '',
		file: meta.file || '',
		title,
		titleSource,
		projectPath,
		projectName: projectLabel( projectPath ),
		gitBranch,
		version,
		startedAt: firstTs || meta.mtimeMs || 0,
		updatedAt: lastTs || meta.mtimeMs || 0,
		messages,
		texts,
		haystack,
		messageCount: messages.filter( ( m ) => m.role !== 'notice' ).length,
		skippedLines,
	}
}

module.exports = {
	parseSession,
	stripInjected,
	messageText,
	mergeAssistantRuns,
	firstLine,
	NOISE_TAGS,
	UNWRAP_TAGS,
}
