'use strict'

/**
 * Just enough of the VS Code API to exercise the extension's own code in
 * plain Node. Installed with `install()`, which intercepts require('vscode').
 */

const Module = require( 'node:module' )

function makeEvent() {
	const listeners = []
	const event = ( listener ) => {
		listeners.push( listener )
		return { dispose() {} }
	}
	event.fire = ( value ) => listeners.forEach( ( listener ) => listener( value ) )
	return event
}

function createStub( settings = {} ) {
	const state = {
		posted: [],
		terminals: [],
		warnings: [],
		errors: [],
		panels: [],
		commands: new Map(),
		settings: Object.assign(
			{
				configDir: '',
				autoRefresh: false,
				refreshIntervalSeconds: 15,
				resumeCommand: 'claude --resume',
				showThinking: true,
			},
			settings
		),
	}

	const webview = {
		cspSource: 'vscode-resource://stub',
		options: {},
		html: '',
		onDidReceiveMessage: makeEvent(),
		postMessage( message ) {
			state.posted.push( message )
			return Promise.resolve( true )
		},
		asWebviewUri( uri ) {
			return { toString: () => 'vscode-resource://stub' + uri.path }
		},
	}

	const vscode = {
		Uri: {
			file: ( p ) => ( { scheme: 'file', path: p, fsPath: p, toString: () => 'file://' + p } ),
			joinPath: ( base, ...parts ) => ( {
				scheme: 'file',
				path: [ base.path ].concat( parts ).join( '/' ),
				toString: () => 'file://' + [ base.path ].concat( parts ).join( '/' ),
			} ),
		},
		ViewColumn: { Active: -1 },
		workspace: {
			getConfiguration: () => ( {
				get: ( key, fallback ) => ( key in state.settings ? state.settings[ key ] : fallback ),
			} ),
			onDidChangeConfiguration: makeEvent(),
			fs: {
				stat: async ( uri ) => {
					if ( state.missingPath && uri.path === state.missingPath ) {
						throw new Error( 'ENOENT' )
					}
					return { type: 2 }
				},
			},
		},
		window: {
			createOutputChannel: () => ( { appendLine() {}, dispose() {} } ),
			createTerminal: ( options ) => {
				const terminal = { options, sent: [], show() {}, sendText( text ) { terminal.sent.push( text ) } }
				state.terminals.push( terminal )
				return terminal
			},
			createWebviewPanel: ( type, title, column, options ) => {
				const panel = {
					type,
					title,
					viewColumn: column,
					options,
					webview: Object.assign( {}, webview, { onDidReceiveMessage: makeEvent() } ),
					onDidDispose: makeEvent(),
					reveal() {},
					dispose() {},
				}
				state.panels.push( panel )
				return panel
			},
			registerWebviewViewProvider: () => ( { dispose() {} } ),
			showWarningMessage: ( message ) => state.warnings.push( message ),
			showErrorMessage: ( message ) => state.errors.push( message ),
		},
		commands: {
			registerCommand: ( name, handler ) => {
				state.commands.set( name, handler )
				return { dispose() {} }
			},
			executeCommand: async () => {},
		},
	}

	return { vscode, state, webview }
}

/**
 * Intercept require('vscode') for the duration of a test file.
 *
 * @param {object} [settings]
 * @returns {{vscode:object,state:object,webview:object,restore:Function}}
 */
function install( settings ) {
	const stub = createStub( settings )
	const originalLoad = Module._load
	Module._load = function ( request, parent, isMain ) {
		if ( request === 'vscode' ) {
			return stub.vscode
		}
		return originalLoad.apply( this, arguments )
	}
	return Object.assign( stub, {
		restore() {
			Module._load = originalLoad
		},
	} )
}

module.exports = { install, createStub }
