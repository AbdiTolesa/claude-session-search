'use strict'

/**
 * The sidebar: a single webview holding the search box, the filters and the
 * results list. A TreeView cannot keep a search box on screen, so the whole
 * panel is a webview.
 *
 * The webview never touches the file system. It posts a query; the extension
 * host searches the index and posts back plain data.
 */

const vscode = require( 'vscode' )
const { searchSessions, parseQuery } = require( './core/search' )
const { makeNonce, contentSecurityPolicy } = require( './webview' )

const VIEW_ID = 'claudeSessionSearch.sessions'

class SessionsPanel {
	/**
	 * @param {vscode.ExtensionContext} context
	 * @param {import('./core/index').SessionIndex} index
	 * @param {object} actions `{ openSession, resumeSession, refresh }`
	 */
	constructor( context, index, actions ) {
		this.context = context
		this.index = index
		this.actions = actions
		this.view = null
		this.query = { text: '', project: '', since: 0 }
		this.timer = null
	}

	/**
	 * @param {vscode.WebviewView} view
	 */
	resolveWebviewView( view ) {
		this.view = view
		view.webview.options = {
			enableScripts: true,
			localResourceRoots: [ vscode.Uri.joinPath( this.context.extensionUri, 'media' ) ],
		}
		view.webview.html = this.html( view.webview )

		view.webview.onDidReceiveMessage( ( message ) => this.onMessage( message ), null, this.context.subscriptions )
		view.onDidChangeVisibility( () => this.onVisibilityChange(), null, this.context.subscriptions )
		view.onDidDispose( () => {
			this.stopPolling()
			this.view = null
		}, null, this.context.subscriptions )

		this.onVisibilityChange()
		this.actions.refresh().catch( () => {} )
	}

	onMessage( message ) {
		if ( ! message || typeof message !== 'object' ) {
			return
		}
		switch ( message.type ) {
			case 'ready':
				this.post()
				break
			case 'query':
				this.query = {
					text: typeof message.text === 'string' ? message.text : '',
					project: typeof message.project === 'string' ? message.project : '',
					since: Number( message.since ) || 0,
				}
				this.post()
				break
			case 'open':
				this.actions.openSession( String( message.id || '' ), {
					messageIndex: Number( message.messageIndex ) || 0,
					terms: this.query.text,
				} )
				break
			case 'resume':
				this.actions.resumeSession( String( message.id || '' ) )
				break
			case 'refresh':
				this.actions.refresh( { force: true } ).catch( () => {} )
				break
			default:
				break
		}
	}

	onVisibilityChange() {
		if ( this.view && this.view.visible ) {
			this.startPolling()
			this.actions.refresh().catch( () => {} )
		} else {
			this.stopPolling()
		}
	}

	startPolling() {
		this.stopPolling()
		const config = vscode.workspace.getConfiguration( 'claudeSessionSearch' )
		if ( ! config.get( 'autoRefresh', true ) ) {
			return
		}
		const seconds = Math.min( 600, Math.max( 3, Number( config.get( 'refreshIntervalSeconds', 15 ) ) || 15 ) )
		this.timer = setInterval( () => {
			if ( this.view && this.view.visible ) {
				this.actions.refresh().catch( () => {} )
			}
		}, seconds * 1000 )
	}

	stopPolling() {
		if ( this.timer ) {
			clearInterval( this.timer )
			this.timer = null
		}
	}

	/** Re-run the current query and send fresh results to the webview. */
	post() {
		if ( ! this.view ) {
			return
		}
		const results = searchSessions( this.index.sessions, this.query )
		this.view.webview.postMessage( {
			type: 'results',
			total: this.index.sessions.length,
			shown: results.length,
			hasQuery: parseQuery( this.query.text ).length > 0,
			projects: this.index.projects(),
			results: results.slice( 0, 200 ).map( ( result ) => ( {
				id: result.id,
				title: result.title,
				titleRanges: result.titleRanges,
				projectName: result.projectName,
				projectPath: result.projectPath,
				gitBranch: result.gitBranch,
				updatedAt: result.updatedAt,
				messageCount: result.messageCount,
				snippets: result.snippets.map( ( snippet ) => ( {
					text: snippet.text,
					ranges: snippet.ranges,
					role: snippet.role,
					messageIndex: snippet.messageIndex,
					truncatedStart: snippet.truncatedStart,
					truncatedEnd: snippet.truncatedEnd,
				} ) ),
			} ) ),
		} )
	}

	/** Move focus into the search box. */
	focusSearch() {
		if ( this.view ) {
			this.view.show( true )
			this.view.webview.postMessage( { type: 'focus' } )
		}
	}

	html( webview ) {
		const nonce = makeNonce()
		const media = ( name ) =>
			webview.asWebviewUri( vscode.Uri.joinPath( this.context.extensionUri, 'media', name ) )

		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${ contentSecurityPolicy( webview, nonce ) }">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${ media( 'panel.css' ) }">
<title>Claude Sessions</title>
</head>
<body>
<header class="toolbar">
	<input id="search" type="search" placeholder="Search sessions" autocomplete="off" spellcheck="false"
		aria-label="Search sessions"
		title="Terms match whole words &#8212; divi finds Divi, not divider. Endings are allowed, so redirect also finds redirects. Use divi* for anything starting with divi, and &quot;quoted words&quot; for an exact phrase.">
	<div class="filters">
		<select id="project" aria-label="Project"><option value="">All projects</option></select>
		<select id="since" aria-label="Date">
			<option value="0">Any time</option>
			<option value="1">Today</option>
			<option value="7">Last 7 days</option>
			<option value="30">Last 30 days</option>
			<option value="365">Last year</option>
		</select>
		<button id="refresh" type="button" title="Refresh">Refresh</button>
	</div>
	<p id="status" class="status" role="status"></p>
</header>
<main id="results" class="results"></main>
<footer class="footer">Unofficial. Not made by Anthropic.</footer>
<script nonce="${ nonce }" src="${ media( 'panel.js' ) }"></script>
</body>
</html>`
	}
}

module.exports = { SessionsPanel, VIEW_ID }
