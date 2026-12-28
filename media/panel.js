// @ts-check
'use strict'

/**
 * Sidebar front-end. Everything from a session is added to the page as text
 * nodes; nothing is ever assigned to innerHTML.
 */
function startPanel() {
	const vscode = acquireVsCodeApi()

	const search = /** @type {HTMLInputElement} */ ( document.getElementById( 'search' ) )
	const project = /** @type {HTMLSelectElement} */ ( document.getElementById( 'project' ) )
	const since = /** @type {HTMLSelectElement} */ ( document.getElementById( 'since' ) )
	const refresh = /** @type {HTMLButtonElement} */ ( document.getElementById( 'refresh' ) )
	const results = /** @type {HTMLElement} */ ( document.getElementById( 'results' ) )
	const status = /** @type {HTMLElement} */ ( document.getElementById( 'status' ) )

	const saved = vscode.getState() || {}
	search.value = saved.text || ''
	since.value = saved.since || '0'
	let savedProject = saved.project || ''

	let debounce = null

	function sinceToTimestamp( days ) {
		const count = Number( days ) || 0
		if ( ! count ) {
			return 0
		}
		if ( count === 1 ) {
			const start = new Date()
			start.setHours( 0, 0, 0, 0 )
			return start.getTime()
		}
		return Date.now() - count * 24 * 60 * 60 * 1000
	}

	function sendQuery() {
		vscode.setState( { text: search.value, project: project.value, since: since.value } )
		vscode.postMessage( {
			type: 'query',
			text: search.value,
			project: project.value,
			since: sinceToTimestamp( since.value ),
		} )
	}

	function queueQuery() {
		if ( debounce ) {
			clearTimeout( debounce )
		}
		debounce = setTimeout( sendQuery, 120 )
	}

	search.addEventListener( 'input', queueQuery )
	project.addEventListener( 'change', sendQuery )
	since.addEventListener( 'change', sendQuery )
	refresh.addEventListener( 'click', () => vscode.postMessage( { type: 'refresh' } ) )
	search.addEventListener( 'keydown', ( event ) => {
		if ( event.key === 'Escape' && search.value ) {
			event.stopPropagation()
			search.value = ''
			sendQuery()
		}
	} )

	/**
	 * Append `text` to `parent`, wrapping the given ranges in <mark>.
	 *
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

	/**
	 * @param {number} ms
	 * @returns {string}
	 */
	function formatDate( ms ) {
		if ( ! ms ) {
			return ''
		}
		const date = new Date( ms )
		const now = new Date()
		const sameDay = date.toDateString() === now.toDateString()
		if ( sameDay ) {
			return date.toLocaleTimeString( undefined, { hour: 'numeric', minute: '2-digit' } )
		}
		const sameYear = date.getFullYear() === now.getFullYear()
		return date.toLocaleDateString( undefined, {
			month: 'short',
			day: 'numeric',
			year: sameYear ? undefined : 'numeric',
		} )
	}

	function makeButton( label, title, onClick ) {
		const button = document.createElement( 'button' )
		button.type = 'button'
		button.className = 'action'
		button.textContent = label
		button.title = title
		button.addEventListener( 'click', ( event ) => {
			event.stopPropagation()
			onClick()
		} )
		return button
	}

	/**
	 * @param {object} result
	 * @returns {HTMLElement}
	 */
	function renderResult( result ) {
		const item = document.createElement( 'article' )
		item.className = 'result'
		item.tabIndex = 0
		item.setAttribute( 'role', 'button' )

		const open = ( messageIndex ) =>
			vscode.postMessage( { type: 'open', id: result.id, messageIndex: messageIndex || 0 } )

		item.addEventListener( 'click', () => open( firstIndex ) )
		item.addEventListener( 'keydown', ( event ) => {
			if ( event.key === 'Enter' || event.key === ' ' ) {
				event.preventDefault()
				open( firstIndex )
			}
		} )

		const firstIndex = result.snippets.length ? result.snippets[ 0 ].messageIndex : 0

		const head = document.createElement( 'div' )
		head.className = 'result-head'

		const title = document.createElement( 'h2' )
		title.className = 'result-title'
		appendHighlighted( title, result.title, result.titleRanges )
		head.appendChild( title )

		head.appendChild(
			makeButton( 'Resume', 'Open a terminal and resume this session', () =>
				vscode.postMessage( { type: 'resume', id: result.id } )
			)
		)
		item.appendChild( head )

		for ( const snippet of result.snippets ) {
			const line = document.createElement( 'p' )
			line.className = 'snippet snippet-' + ( snippet.role === 'user' ? 'user' : 'assistant' )

			const who = document.createElement( 'span' )
			who.className = 'who'
			who.textContent = snippet.role === 'user' ? 'You: ' : 'Claude: '
			line.appendChild( who )

			if ( snippet.truncatedStart ) {
				line.appendChild( document.createTextNode( '…' ) )
			}
			appendHighlighted( line, snippet.text, snippet.ranges )
			if ( snippet.truncatedEnd ) {
				line.appendChild( document.createTextNode( '…' ) )
			}

			line.addEventListener( 'click', ( event ) => {
				event.stopPropagation()
				open( snippet.messageIndex )
			} )
			item.appendChild( line )
		}

		const meta = document.createElement( 'p' )
		meta.className = 'meta'
		const parts = [ result.projectName, formatDate( result.updatedAt ), result.messageCount + ' messages' ]
		if ( result.gitBranch ) {
			parts.splice( 1, 0, result.gitBranch )
		}
		meta.textContent = parts.filter( Boolean ).join( ' · ' )
		meta.title = result.projectPath || ''
		item.appendChild( meta )

		return item
	}

	/**
	 * Project names repeat across different paths, so disambiguate by parent.
	 *
	 * @param {Array<{path:string,name:string,count:number}>} projects
	 */
	function fillProjects( projects ) {
		const current = project.value || savedProject
		const seen = new Map()
		for ( const entry of projects ) {
			seen.set( entry.name, ( seen.get( entry.name ) || 0 ) + 1 )
		}

		while ( project.options.length > 1 ) {
			project.remove( 1 )
		}
		for ( const entry of projects ) {
			const option = document.createElement( 'option' )
			option.value = entry.path
			const parent = entry.path.split( /[\\/]/ ).filter( Boolean ).slice( -2, -1 )[ 0 ]
			const label = seen.get( entry.name ) > 1 && parent ? parent + '/' + entry.name : entry.name
			option.textContent = label + ' (' + entry.count + ')'
			option.title = entry.path
			project.appendChild( option )
		}
		if ( current && Array.from( project.options ).some( ( o ) => o.value === current ) ) {
			project.value = current
			savedProject = ''
		}
	}

	function render( message ) {
		fillProjects( message.projects || [] )
		results.textContent = ''

		if ( ! message.results.length ) {
			const empty = document.createElement( 'p' )
			empty.className = 'empty'
			empty.textContent = message.total
				? 'No sessions match.'
				: 'No Claude Code sessions found yet.'
			results.appendChild( empty )
		} else {
			const fragment = document.createDocumentFragment()
			for ( const result of message.results ) {
				fragment.appendChild( renderResult( result ) )
			}
			results.appendChild( fragment )
		}

		const shown = message.results.length
		status.textContent = message.hasQuery
			? shown + ( message.shown > shown ? ' of ' + message.shown : '' ) + ' matching ' +
				( message.shown === 1 ? 'session' : 'sessions' )
			: message.total + ( message.total === 1 ? ' session' : ' sessions' )
	}

	window.addEventListener( 'message', ( event ) => {
		const message = event.data
		if ( ! message ) {
			return
		}
		if ( message.type === 'results' ) {
			render( message )
		} else if ( message.type === 'focus' ) {
			search.focus()
			search.select()
		}
	} )

	vscode.postMessage( { type: 'ready' } )
	if ( search.value || since.value !== '0' ) {
		sendQuery()
	}
}

startPanel()
