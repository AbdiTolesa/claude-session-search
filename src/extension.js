'use strict'

/**
 * Claude Code Session Search — an unofficial extension, not made by
 * Anthropic. It only ever reads from the Claude config directory, and makes
 * no network requests of any kind.
 */

const vscode = require( 'vscode' )
const { SessionIndex } = require( './core/index' )
const { projectsDir, isSafeSessionId } = require( './core/paths' )
const { SessionsPanel, VIEW_ID } = require( './panel' )
const { SessionViewer } = require( './viewer' )

let index = null
let panel = null
let viewer = null
let output = null
let refreshing = null

function log( message ) {
	if ( output ) {
		output.appendLine( new Date().toISOString() + '  ' + message )
	}
}

function currentProjectsDir() {
	const configured = vscode.workspace.getConfiguration( 'claudeSessionSearch' ).get( 'configDir', '' )
	return projectsDir( configured )
}

function currentMaxFileBytes() {
	const megabytes = Number(
		vscode.workspace.getConfiguration( 'claudeSessionSearch' ).get( 'maxSessionFileMB', 512 )
	)
	return Math.max( 1, megabytes || 512 ) * 1024 * 1024
}

/**
 * Refresh the index, coalescing overlapping calls.
 *
 * @param {object} [options] `{ force }`
 * @returns {Promise<void>}
 */
async function refresh( options = {} ) {
	if ( refreshing ) {
		return refreshing
	}
	refreshing = ( async () => {
		try {
			const result = await index.refresh()
			if ( result.parsed || result.removed || options.force ) {
				log( `indexed ${ index.sessions.length } sessions (${ result.parsed } read, ${ result.removed } gone)` )
				for ( const entry of index.skipped ) {
					log( `skipped ${ entry.file }: ${ Math.round( entry.size / 1048576 ) } MB is over the limit` )
				}
				if ( panel ) {
					panel.post()
				}
			} else if ( options.force && panel ) {
				panel.post()
			}
		} catch ( error ) {
			log( 'refresh failed: ' + ( error && error.message ) )
		} finally {
			refreshing = null
		}
	} )()
	return refreshing
}

/**
 * @param {string} id
 * @param {object} [options] `{ messageIndex, terms }`
 */
async function openSession( id, options = {} ) {
	if ( ! index.get( id ) ) {
		await refresh( { force: true } )
	}
	const session = index.get( id )
	if ( ! session ) {
		vscode.window.showWarningMessage( 'That session is no longer on disk.' )
		return
	}
	viewer.show( session, options )
}

/**
 * Open a terminal in the session's folder and resume it there.
 *
 * @param {string} id
 */
async function resumeSession( id ) {
	const session = index.get( id )
	if ( ! session ) {
		vscode.window.showWarningMessage( 'That session is no longer on disk.' )
		return
	}
	if ( ! isSafeSessionId( id ) ) {
		vscode.window.showErrorMessage( 'This session has an unusual id, so it was not passed to a terminal.' )
		return
	}

	const configured = vscode.workspace
		.getConfiguration( 'claudeSessionSearch' )
		.get( 'resumeCommand', 'claude --resume' )
	const command = String( configured || 'claude --resume' ).trim()

	let cwd
	if ( session.projectPath ) {
		try {
			const uri = vscode.Uri.file( session.projectPath )
			await vscode.workspace.fs.stat( uri )
			cwd = uri
		} catch ( error ) {
			vscode.window.showWarningMessage(
				`The folder for this session is gone (${ session.projectPath }); opening a terminal here instead.`
			)
		}
	}

	const terminal = vscode.window.createTerminal( {
		name: 'Claude: ' + session.projectName,
		cwd,
	} )
	terminal.show()
	terminal.sendText( `${ command } ${ id }` )
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate( context ) {
	output = vscode.window.createOutputChannel( 'Claude Code Session Search' )
	context.subscriptions.push( output )

	index = new SessionIndex( { dir: currentProjectsDir(), maxFileBytes: currentMaxFileBytes() } )
	viewer = new SessionViewer( context, { resumeSession } )
	panel = new SessionsPanel( context, index, { openSession, resumeSession, refresh } )

	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider( VIEW_ID, panel, {
			webviewOptions: { retainContextWhenHidden: true },
		} )
	)

	context.subscriptions.push(
		vscode.commands.registerCommand( 'claudeSessionSearch.refresh', () => refresh( { force: true } ) ),
		vscode.commands.registerCommand( 'claudeSessionSearch.focusSearch', async () => {
			await vscode.commands.executeCommand( 'claudeSessionSearch.sessions.focus' )
			panel.focusSearch()
		} ),
		vscode.commands.registerCommand( 'claudeSessionSearch.openSession', ( id, options ) =>
			openSession( String( id || '' ), options || {} )
		),
		vscode.commands.registerCommand( 'claudeSessionSearch.resumeSession', ( id ) =>
			resumeSession( String( id || '' ) )
		)
	)

	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration( ( event ) => {
			if (
				event.affectsConfiguration( 'claudeSessionSearch.configDir' ) ||
				event.affectsConfiguration( 'claudeSessionSearch.maxSessionFileMB' )
			) {
				index.dir = currentProjectsDir()
				index.maxFileBytes = currentMaxFileBytes()
				index.cache.clear()
				refresh( { force: true } )
			}
			if ( event.affectsConfiguration( 'claudeSessionSearch.autoRefresh' ) ||
				event.affectsConfiguration( 'claudeSessionSearch.refreshIntervalSeconds' ) ) {
				panel.onVisibilityChange()
			}
		} )
	)

	log( 'reading sessions from ' + index.dir )
	refresh( { force: true } )
}

function deactivate() {
	if ( panel ) {
		panel.stopPolling()
	}
}

module.exports = { activate, deactivate }
