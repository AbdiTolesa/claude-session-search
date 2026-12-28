// @ts-check
'use strict'

/**
 * Conversation viewer front-end. Session text reaches the page only through
 * textContent; the only elements built from the data are the ones created here.
 */
function startViewer() {
	const vscode = acquireVsCodeApi()

	const dataNode = document.getElementById( 'session-data' )
	const root = document.getElementById( 'root' )
	if ( ! dataNode || ! root ) {
		return
	}

	let payload
	try {
		payload = JSON.parse( dataNode.textContent || '{}' )
	} catch ( error ) {
		root.textContent = 'This conversation could not be read.'
		return
	}

	const session = payload.session
	const focusIndex = Number( payload.focusMessageIndex ) || 0

	/**
	 * @param {HTMLElement} parent
	 * @param {string} text
	 * @param {Array<[number, number]>} ranges
	 */
	function appendHighlighted( parent, text, ranges ) {
		if ( ! ranges || ! ranges.length ) {
			parent.appendChild( document.createTextNode( text ) )
			return
		}
		let at = 0
		for ( const range of ranges ) {
			const start = Math.max( at, range[ 0 ] )
			const end = Math.max( start, range[ 1 ] )
			if ( start > at ) {
				parent.appendChild( document.createTextNode( text.slice( at, start ) ) )
			}
			const mark = document.createElement( 'mark' )
			mark.textContent = text.slice( start, end )
			parent.appendChild( mark )
			at = end
		}
		if ( at < text.length ) {
			parent.appendChild( document.createTextNode( text.slice( at ) ) )
		}
	}

	function formatDateTime( ms ) {
		if ( ! ms ) {
			return ''
		}
		return new Date( ms ).toLocaleString( undefined, {
			month: 'short',
			day: 'numeric',
			year: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
		} )
	}

	function makeHeader() {
		const header = document.createElement( 'header' )
		header.className = 'conversation-header'

		const title = document.createElement( 'h1' )
		title.textContent = session.title
		header.appendChild( title )

		const meta = document.createElement( 'p' )
		meta.className = 'meta'
		meta.textContent = [
			session.projectPath || session.projectName,
			session.gitBranch,
			formatDateTime( session.startedAt ),
		]
			.filter( Boolean )
			.join( ' · ' )
		header.appendChild( meta )

		const actions = document.createElement( 'div' )
		actions.className = 'actions'

		const resume = document.createElement( 'button' )
		resume.type = 'button'
		resume.className = 'primary'
		resume.textContent = 'Resume in terminal'
		resume.addEventListener( 'click', () => vscode.postMessage( { type: 'resume' } ) )
		actions.appendChild( resume )

		const note = document.createElement( 'span' )
		note.className = 'note'
		note.textContent = 'Unofficial. Not made by Anthropic.'
		actions.appendChild( note )

		header.appendChild( actions )
		return header
	}

	/**
	 * @param {object} block
	 * @returns {HTMLElement}
	 */
	function makeCodeBlock( block ) {
		const wrapper = document.createElement( 'div' )
		wrapper.className = 'code'

		const bar = document.createElement( 'div' )
		bar.className = 'code-bar'

		const language = document.createElement( 'span' )
		language.className = 'language'
		language.textContent = block.language || 'text'
		bar.appendChild( language )

		const copy = document.createElement( 'button' )
		copy.type = 'button'
		copy.className = 'copy'
		copy.textContent = 'Copy'
		copy.addEventListener( 'click', () => {
			const done = () => {
				copy.textContent = 'Copied'
				setTimeout( () => {
					copy.textContent = 'Copy'
				}, 1200 )
			}
			if ( navigator.clipboard && navigator.clipboard.writeText ) {
				navigator.clipboard.writeText( block.text ).then( done, () => {
					copy.textContent = 'Press ' + ( navigator.platform.indexOf( 'Mac' ) === 0 ? '⌘C' : 'Ctrl+C' )
				} )
			}
		} )
		bar.appendChild( copy )
		wrapper.appendChild( bar )

		const pre = document.createElement( 'pre' )
		const code = document.createElement( 'code' )
		appendHighlighted( code, block.text, block.ranges )
		pre.appendChild( code )
		wrapper.appendChild( pre )

		return wrapper
	}

	/**
	 * @param {object} block
	 * @returns {HTMLElement|null}
	 */
	function makeBlock( block ) {
		if ( block.kind === 'code' ) {
			return makeCodeBlock( block )
		}
		if ( block.kind === 'tool' ) {
			const tool = document.createElement( 'p' )
			tool.className = 'tool'
			tool.textContent = 'used ' + block.text
			return tool
		}
		if ( block.kind === 'note' ) {
			const note = document.createElement( 'p' )
			note.className = 'inline-note'
			note.textContent = block.text
			return note
		}
		if ( block.kind === 'thinking' ) {
			const details = document.createElement( 'details' )
			details.className = 'thinking'
			const summary = document.createElement( 'summary' )
			summary.textContent = 'Thinking'
			details.appendChild( summary )
			const body = document.createElement( 'p' )
			appendHighlighted( body, block.text, block.ranges )
			details.appendChild( body )
			if ( block.ranges && block.ranges.length ) {
				details.open = true
			}
			return details
		}
		const paragraph = document.createElement( 'p' )
		paragraph.className = 'prose'
		appendHighlighted( paragraph, block.text, block.ranges )
		return paragraph
	}

	function makeMessage( message ) {
		if ( message.role === 'notice' ) {
			const notice = document.createElement( 'p' )
			notice.className = 'notice'
			notice.id = 'message-' + message.index
			notice.textContent = message.blocks.map( ( b ) => b.text ).join( ' ' )
			return notice
		}

		const article = document.createElement( 'article' )
		article.className = 'message message-' + ( message.role === 'user' ? 'user' : 'assistant' )
		article.id = 'message-' + message.index

		const who = document.createElement( 'div' )
		who.className = 'who'
		const name = document.createElement( 'span' )
		name.className = 'name'
		name.textContent = message.role === 'user' ? 'You' : 'Claude'
		who.appendChild( name )
		const time = document.createElement( 'span' )
		time.className = 'time'
		time.textContent = formatDateTime( message.ts )
		who.appendChild( time )
		article.appendChild( who )

		const body = document.createElement( 'div' )
		body.className = 'body'
		for ( const block of message.blocks ) {
			const node = makeBlock( block )
			if ( node ) {
				body.appendChild( node )
			}
		}
		article.appendChild( body )
		return article
	}

	root.appendChild( makeHeader() )

	const list = document.createElement( 'div' )
	list.className = 'conversation'
	const fragment = document.createDocumentFragment()
	for ( const message of session.messages ) {
		fragment.appendChild( makeMessage( message ) )
	}
	list.appendChild( fragment )
	root.appendChild( list )

	const target = document.getElementById( 'message-' + focusIndex )
	if ( target ) {
		target.classList.add( 'focused' )
		target.scrollIntoView( { block: 'center' } )
	}
}

startViewer()
