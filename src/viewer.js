'use strict'

/**
 * The conversation viewer: one webview panel per session, opened as an editor
 * tab, scrolled to the message that matched.
 */

const vscode = require( 'vscode' )
const { splitCodeBlocks } = require( './core/markdown' )
const { parseQuery, highlightRanges } = require( './core/search' )
const { makeNonce, contentSecurityPolicy } = require( './webview' )

class SessionViewer {
	/**
	 * @param {vscode.ExtensionContext} context
	 * @param {object} actions `{ resumeSession }`
	 */
	constructor( context, actions ) {
		this.context = context
		this.actions = actions
		/** @type {Map<string, vscode.WebviewPanel>} */
		this.panels = new Map()
	}

	/**
	 * @param {object} session Parsed session.
	 * @param {object} [options] `{ messageIndex, terms }`
	 */
	show( session, options = {} ) {
		const existing = this.panels.get( session.id )
		const column = vscode.ViewColumn.Active

		const panel =
			existing ||
			vscode.window.createWebviewPanel(
				'claudeSessionSearch.conversation',
				session.title,
				column,
				{
					enableScripts: true,
					retainContextWhenHidden: true,
					localResourceRoots: [ vscode.Uri.joinPath( this.context.extensionUri, 'media' ) ],
				}
			)

		if ( ! existing ) {
			this.panels.set( session.id, panel )
			panel.onDidDispose( () => this.panels.delete( session.id ), null, this.context.subscriptions )
			panel.webview.onDidReceiveMessage(
				( message ) => {
					if ( message && message.type === 'resume' ) {
						this.actions.resumeSession( session.id )
					}
				},
				null,
				this.context.subscriptions
			)
		}

		panel.title = session.title
		panel.webview.html = this.html( panel.webview, session, options )
		panel.reveal( panel.viewColumn || column, false )
	}

	/**
	 * Build the data the viewer page renders.
	 *
	 * @param {object} session
	 * @param {string} queryText
	 * @returns {object}
	 */
	buildModel( session, queryText ) {
		const terms = parseQuery( queryText )
		const showThinking = vscode.workspace
			.getConfiguration( 'claudeSessionSearch' )
			.get( 'showThinking', true )

		const messages = session.messages.map( ( message, index ) => ( {
			index,
			role: message.role,
			ts: message.ts,
			blocks: message.blocks
				.filter( ( block ) => block.type !== 'thinking' || showThinking )
				.flatMap( ( block ) => {
					if ( block.type !== 'text' && block.type !== 'thinking' ) {
						return [ { kind: block.type, text: block.text, ranges: [] } ]
					}
					return splitCodeBlocks( block.text ).map( ( part ) => ( {
						kind: block.type === 'thinking' ? 'thinking' : part.type,
						language: part.language || '',
						text: part.text,
						ranges: highlightRanges( part.text, terms ),
					} ) )
				} ),
		} ) )

		return {
			id: session.id,
			title: session.title,
			projectName: session.projectName,
			projectPath: session.projectPath,
			gitBranch: session.gitBranch,
			startedAt: session.startedAt,
			updatedAt: session.updatedAt,
			messages,
		}
	}

	html( webview, session, options ) {
		const nonce = makeNonce()
		const media = ( name ) =>
			webview.asWebviewUri( vscode.Uri.joinPath( this.context.extensionUri, 'media', name ) )

		const model = this.buildModel( session, options.terms || '' )
		const payload = {
			session: model,
			focusMessageIndex: Number( options.messageIndex ) || 0,
		}

		// Embedded as JSON inside a script tag: "<" is escaped so the data can
		// never close the tag early, and the page reads it with JSON.parse.
		const json = JSON.stringify( payload )
			.replace( /</g, '\\u003c' )
			.replace( /[\u2028\u2029]/g, ( ch ) => '\\u' + ch.charCodeAt( 0 ).toString( 16 ) )

		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${ contentSecurityPolicy( webview, nonce ) }">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${ media( 'viewer.css' ) }">
<title>Conversation</title>
</head>
<body>
<div id="root"></div>
<script nonce="${ nonce }" type="application/json" id="session-data">${ json }</script>
<script nonce="${ nonce }" src="${ media( 'viewer.js' ) }"></script>
</body>
</html>`
	}
}

module.exports = { SessionViewer }
