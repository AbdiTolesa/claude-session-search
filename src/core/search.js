'use strict'

/**
 * Query parsing, matching and snippet building.
 *
 * A query is a list of terms, all of which must appear somewhere in the
 * session ("and"). A term in double quotes matches that exact phrase.
 * Matching is case-insensitive and plain-text: no regular expressions reach
 * this layer from user input.
 *
 * Terms match whole words, so `divi` finds "Divi" but not "divider" or
 * "divide". A common English ending may follow — `redirect` also finds
 * "redirects", "redirected" and "redirecting" — because that is nearly always
 * what someone meant. For the looser behaviour there is an explicit wildcard:
 *
 *   divi*     anything starting with "divi": Divi, divider, divide
 *   *divi     anything ending with "divi"
 *   *divi*    "divi" anywhere inside a word: subdivided
 */

const SNIPPET_RADIUS = 90
const MAX_SNIPPETS_PER_SESSION = 3

/** Letters, numbers and underscore: what counts as part of a word. */
const WORD_CHAR = /[\p{L}\p{N}_]/u

/** Endings a whole-word match may absorb, longest first. */
const ENDINGS = [ 'ing', 'es', 'ed', 's' ]

/**
 * @param {string|undefined} character
 * @returns {boolean}
 */
function isWordChar( character ) {
	return character !== undefined && WORD_CHAR.test( character )
}

/**
 * Split a query string into terms.
 *
 * A leading or trailing `*` on an unquoted term loosens that end of the match,
 * so `divi*` matches any word starting with "divi".
 *
 * @param {string} query
 * @returns {Array<{text:string,lower:string,phrase:boolean,looseStart:boolean,looseEnd:boolean}>}
 */
function parseQuery( query ) {
	const terms = []
	const text = String( query || '' )
	const re = /"([^"]*)"|(\S+)/g
	let match
	while ( ( match = re.exec( text ) ) !== null ) {
		const phrase = match[ 1 ] !== undefined
		let value = ( phrase ? match[ 1 ] : match[ 2 ] ).trim()
		let looseStart = false
		let looseEnd = false

		if ( ! phrase ) {
			// A term of nothing but stars has no words in it to look for.
			if ( /^\*+$/.test( value ) ) {
				continue
			}
			if ( value.startsWith( '*' ) ) {
				looseStart = true
				value = value.replace( /^\*+/, '' )
			}
			if ( value.endsWith( '*' ) ) {
				looseEnd = true
				value = value.replace( /\*+$/, '' )
			}
		}

		if ( value ) {
			terms.push( { text: value, lower: value.toLowerCase(), phrase, looseStart, looseEnd } )
		}
	}
	return terms
}

/**
 * Where a whole-word match ends, allowing one common ending.
 *
 * @param {string} lowerText
 * @param {number} end Offset just past the matched term.
 * @returns {number} The end of the match, or -1 if a word carries on past it.
 */
function wordEnd( lowerText, end ) {
	if ( ! isWordChar( lowerText[ end ] ) ) {
		return end
	}
	for ( const ending of ENDINGS ) {
		const after = end + ending.length
		if ( lowerText.startsWith( ending, end ) && ! isWordChar( lowerText[ after ] ) ) {
			return after
		}
	}
	return -1
}

/**
 * Every place `term` matches in the text, as whole words unless the term
 * carries a wildcard.
 *
 * Both strings are compared in lower case; the caller lower-cases the text
 * once and keeps it, so this does no allocation of its own.
 *
 * @param {string} lowerText Already lower-cased text.
 * @param {object} term One term from parseQuery.
 * @returns {Array<[number, number]>} Start/end offsets.
 */
function findTerm( lowerText, term ) {
	const out = []
	const needle = term.lower
	if ( ! needle ) {
		return out
	}

	const boundedStart = ! term.looseStart && isWordChar( needle[ 0 ] )
	const boundedEnd = ! term.looseEnd && isWordChar( needle[ needle.length - 1 ] )

	let from = 0
	for ( ;; ) {
		const at = lowerText.indexOf( needle, from )
		if ( at === -1 ) {
			break
		}
		from = at + needle.length

		let start = at
		let end = at + needle.length

		if ( boundedStart ) {
			if ( isWordChar( lowerText[ start - 1 ] ) ) {
				continue
			}
		} else if ( term.looseStart ) {
			// Highlight the whole word the match sits inside.
			while ( isWordChar( lowerText[ start - 1 ] ) ) {
				start--
			}
		}

		if ( boundedEnd ) {
			const stop = wordEnd( lowerText, end )
			if ( stop === -1 ) {
				continue
			}
			end = stop
		} else if ( term.looseEnd ) {
			while ( isWordChar( lowerText[ end ] ) ) {
				end++
			}
		}

		out.push( [ start, end ] )
		if ( out.length > 500 ) {
			break
		}
	}
	return out
}

/**
 * Merge overlapping or touching ranges, in place order.
 *
 * @param {Array<[number,number]>} ranges
 * @returns {Array<[number,number]>}
 */
function mergeRanges( ranges ) {
	const sorted = ranges.slice().sort( ( a, b ) => a[ 0 ] - b[ 0 ] )
	const out = []
	for ( const range of sorted ) {
		const last = out[ out.length - 1 ]
		if ( last && range[ 0 ] <= last[ 1 ] ) {
			last[ 1 ] = Math.max( last[ 1 ], range[ 1 ] )
		} else {
			out.push( [ range[ 0 ], range[ 1 ] ] )
		}
	}
	return out
}

/**
 * Build a short excerpt around the first match, with highlight ranges
 * relative to the excerpt.
 *
 * @param {string} text Message text.
 * @param {Array<[number,number]>} ranges Matches within `text`.
 * @returns {{text:string,ranges:Array<[number,number]>,truncatedStart:boolean,truncatedEnd:boolean}}
 */
function buildSnippet( text, ranges ) {
	const first = ranges[ 0 ]
	let start = Math.max( 0, first[ 0 ] - SNIPPET_RADIUS )
	let end = Math.min( text.length, first[ 1 ] + SNIPPET_RADIUS )

	// Prefer not to cut a word in half.
	if ( start > 0 ) {
		const space = text.indexOf( ' ', start )
		if ( space !== -1 && space < first[ 0 ] ) {
			start = space + 1
		}
	}
	if ( end < text.length ) {
		const space = text.lastIndexOf( ' ', end )
		if ( space !== -1 && space > first[ 1 ] ) {
			end = space
		}
	}

	const slice = text.slice( start, end ).replace( /\s+/g, ' ' ).trim()
	// Re-locate ranges inside the collapsed slice by matching the same terms.
	const inside = []
	for ( const range of ranges ) {
		if ( range[ 0 ] >= start && range[ 1 ] <= end ) {
			inside.push( [ range[ 0 ] - start, range[ 1 ] - start ] )
		}
	}

	// Whitespace collapsing shifts offsets, so recompute against the slice by
	// searching for the matched substrings in order.
	const raw = text.slice( start, end )
	const lowerSlice = slice.toLowerCase()
	const adjusted = []
	let cursor = 0
	for ( const range of inside ) {
		const needle = raw.slice( range[ 0 ], range[ 1 ] ).replace( /\s+/g, ' ' ).trim().toLowerCase()
		if ( ! needle ) {
			continue
		}
		const at = lowerSlice.indexOf( needle, cursor )
		if ( at === -1 ) {
			continue
		}
		adjusted.push( [ at, at + needle.length ] )
		cursor = at + needle.length
	}

	return {
		text: slice,
		ranges: mergeRanges( adjusted ),
		truncatedStart: start > 0,
		truncatedEnd: end < text.length,
	}
}

/**
 * Does the session match, and where?
 *
 * @param {object} session Parsed session.
 * @param {Array<object>} terms Output of parseQuery.
 * @returns {{score:number,snippets:Array<object>,titleRanges:Array<[number,number]>}|null}
 */
function matchSession( session, terms ) {
	if ( ! terms.length ) {
		return { score: 0, snippets: [], titleRanges: [] }
	}

	// Fast reject: every term must match somewhere in the session.
	for ( const term of terms ) {
		if ( session.haystack.indexOf( term.lower ) === -1 || ! findTerm( session.haystack, term ).length ) {
			return null
		}
	}

	const lowerTitle = session.title.toLowerCase()
	const titleRanges = mergeRanges( terms.flatMap( ( term ) => findTerm( lowerTitle, term ) ) )

	let score = titleRanges.length ? 50 : 0
	const snippets = []

	for ( let i = 0; i < session.messages.length; i++ ) {
		const text = session.texts[ i ]
		if ( ! text ) {
			continue
		}
		const lower = text.toLowerCase()
		const ranges = []
		let termsHere = 0
		for ( const term of terms ) {
			const found = findTerm( lower, term )
			if ( found.length ) {
				termsHere++
				for ( const range of found ) {
					ranges.push( range )
				}
			}
		}
		if ( ! ranges.length ) {
			continue
		}
		score += ranges.length + termsHere * 5
		if ( termsHere === terms.length ) {
			score += 25
		}
		if ( snippets.length < MAX_SNIPPETS_PER_SESSION ) {
			const snippet = buildSnippet( text, mergeRanges( ranges ) )
			snippet.messageIndex = i
			snippet.role = session.messages[ i ].role
			snippets.push( snippet )
		}
	}

	if ( ! snippets.length && ! titleRanges.length ) {
		// Terms are present only in text we do not show (nothing to point at).
		return null
	}

	return { score, snippets, titleRanges }
}

/**
 * Filter and rank sessions.
 *
 * @param {Array<object>} sessions
 * @param {object} query `{ text, project, since }`
 * @returns {Array<object>} Result rows, newest or best-scoring first.
 */
function searchSessions( sessions, query = {} ) {
	const terms = parseQuery( query.text )
	const project = query.project || ''
	const since = Number( query.since ) || 0
	const results = []

	for ( const session of sessions ) {
		if ( project && session.projectPath !== project ) {
			continue
		}
		if ( since && session.updatedAt < since ) {
			continue
		}
		const match = matchSession( session, terms )
		if ( ! match ) {
			continue
		}
		results.push( {
			id: session.id,
			title: session.title,
			titleRanges: match.titleRanges,
			projectName: session.projectName,
			projectPath: session.projectPath,
			gitBranch: session.gitBranch,
			updatedAt: session.updatedAt,
			messageCount: session.messageCount,
			score: match.score,
			snippets: match.snippets,
		} )
	}

	results.sort( ( a, b ) => {
		if ( terms.length && b.score !== a.score ) {
			return b.score - a.score
		}
		return b.updatedAt - a.updatedAt
	} )

	return results
}

/**
 * Highlight ranges for every occurrence of the terms in a text.
 *
 * @param {string} text
 * @param {Array<object>} terms
 * @returns {Array<[number,number]>}
 */
function highlightRanges( text, terms ) {
	if ( ! terms || ! terms.length ) {
		return []
	}
	const lower = String( text ).toLowerCase()
	return mergeRanges( terms.flatMap( ( term ) => findTerm( lower, term ) ) )
}

module.exports = {
	parseQuery,
	matchSession,
	searchSessions,
	highlightRanges,
	buildSnippet,
	findTerm,
	mergeRanges,
}
