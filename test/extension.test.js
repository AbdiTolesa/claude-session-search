'use strict'

const test = require( 'node:test' )
const assert = require( 'node:assert' )
const fs = require( 'node:fs' )
const fsp = require( 'node:fs/promises' )
const os = require( 'node:os' )
const path = require( 'node:path' )

const { install } = require( './vscode-stub' )
const { user, assistant, session, resetClock } = require( './helpers' )

const stub = install()
const { SessionViewer } = require( '../src/viewer' )
const { SessionsPanel } = require( '../src/panel' )
const { SessionIndex } = require( '../src/core/index' )
const extension = require( '../src/extension' )

test.after( () => stub.restore() )

const context = {
	extensionUri: { scheme: 'file', path: '/ext', toString: () => 'file:///ext' },
	subscriptions: [],
}

function makeSession( lines ) {
	resetClock()
	const { parseSession } = require( '../src/core/parser' )
	return parseSession( session( lines ), { id: 'abc123', projectDirName: '-work-demo' } )
}

test( 'the viewer renders a conversation with a strict policy and no raw HTML', () => {
	const viewer = new SessionViewer( context, { resumeSession() {} } )
	const parsed = makeSession( [
		user( 'look at <script>alert(1)</script> please' ),
		assistant( 'Here:\n\n```js\nconst x = "</script>"\n```\n\nDone.' ),
	] )

	const html = viewer.html( stub.webview, parsed, { messageIndex: 1, terms: 'done' } )

	assert.match( html, /default-src 'none'/ )
	assert.match( html, /script-src 'nonce-[A-Za-z0-9]+'/ )
	assert.ok( ! html.includes( '<script>alert(1)</script>' ), 'user text must not appear as markup' )
	assert.ok( ! /<\/script>"/.test( html.split( 'session-data' )[ 1 ] || '' ), 'embedded JSON must not close the tag' )
	assert.ok( html.includes( '\\u003c' ), 'angle brackets in data are escaped' )
} )

test( 'the viewer model splits code out and marks the searched words', () => {
	const viewer = new SessionViewer( context, { resumeSession() {} } )
	const parsed = makeSession( [
		user( 'how?' ),
		assistant( 'Try this:\n\n```sh\nnpm run build\n```\n\nThat builds it.' ),
	] )

	const model = viewer.buildModel( parsed, 'build' )
	const kinds = model.messages[ 1 ].blocks.map( ( b ) => b.kind )

	assert.deepStrictEqual( kinds, [ 'prose', 'code', 'prose' ] )
	const code = model.messages[ 1 ].blocks[ 1 ]
	assert.strictEqual( code.language, 'sh' )
	assert.ok( code.ranges.length, 'matches inside code are highlighted' )
	assert.strictEqual( code.text.slice( code.ranges[ 0 ][ 0 ], code.ranges[ 0 ][ 1 ] ), 'build' )
} )

test( 'the viewer can hide thinking', () => {
	stub.state.settings.showThinking = false
	const viewer = new SessionViewer( context, { resumeSession() {} } )
	const parsed = makeSession( [
		user( 'hi' ),
		assistant( [ { type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Hello' } ] ),
	] )

	const kinds = viewer.buildModel( parsed, '' ).messages[ 1 ].blocks.map( ( b ) => b.kind )
	assert.deepStrictEqual( kinds, [ 'prose' ] )
	stub.state.settings.showThinking = true
} )

test( 'the panel answers a query with results for the webview', async ( t ) => {
	const root = await fsp.mkdtemp( path.join( os.tmpdir(), 'session-search-ext-' ) )
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )
	const projects = path.join( root, 'projects', '-work-demo' )
	await fsp.mkdir( projects, { recursive: true } )
	resetClock()
	await fsp.writeFile(
		path.join( projects, 'abc123.jsonl' ),
		session( [ user( 'the deploy keeps failing' ), assistant( 'Check the build log.' ) ] )
	)

	const index = new SessionIndex( { dir: path.join( root, 'projects' ) } )
	await index.refresh()

	const panel = new SessionsPanel( context, index, {
		openSession() {},
		resumeSession() {},
		refresh: async () => {},
	} )
	panel.view = { visible: true, webview: stub.webview, show() {} }

	stub.state.posted.length = 0
	panel.onMessage( { type: 'query', text: 'deploy' } )

	const message = stub.state.posted.pop()
	assert.strictEqual( message.type, 'results' )
	assert.strictEqual( message.results.length, 1 )
	assert.strictEqual( message.hasQuery, true )
	assert.strictEqual( message.results[ 0 ].id, 'abc123' )
	assert.ok( message.results[ 0 ].snippets[ 0 ].text.includes( 'deploy' ) )

	stub.state.posted.length = 0
	panel.onMessage( { type: 'query', text: 'nothing like this' } )
	assert.strictEqual( stub.state.posted.pop().results.length, 0 )
} )

test( 'the panel passes clicks on to the host', () => {
	const calls = []
	const panel = new SessionsPanel( context, new SessionIndex( { dir: '/none' } ), {
		openSession: ( id, options ) => calls.push( [ 'open', id, options.messageIndex ] ),
		resumeSession: ( id ) => calls.push( [ 'resume', id ] ),
		refresh: async () => calls.push( [ 'refresh' ] ),
	} )
	panel.view = { visible: true, webview: stub.webview, show() {} }

	panel.onMessage( { type: 'open', id: 'abc123', messageIndex: 4 } )
	panel.onMessage( { type: 'resume', id: 'abc123' } )
	panel.onMessage( { type: 'refresh' } )
	panel.onMessage( { type: 'nonsense' } )
	panel.onMessage( null )

	assert.deepStrictEqual( calls, [ [ 'open', 'abc123', 4 ], [ 'resume', 'abc123' ], [ 'refresh' ] ] )
} )

test( 'resuming opens a terminal in the project folder with the session id', async ( t ) => {
	const root = await fsp.mkdtemp( path.join( os.tmpdir(), 'session-search-resume-' ) )
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )
	const projects = path.join( root, 'projects', '-work-demo' )
	await fsp.mkdir( projects, { recursive: true } )
	resetClock()
	await fsp.writeFile( path.join( projects, 'abc123.jsonl' ), session( [ user( 'hello' ) ] ) )

	stub.state.settings.configDir = root
	extension.activate( context )
	await new Promise( ( resolve ) => setTimeout( resolve, 50 ) )

	stub.state.terminals.length = 0
	await stub.state.commands.get( 'claudeSessionSearch.resumeSession' )( 'abc123' )

	const terminal = stub.state.terminals.pop()
	assert.ok( terminal, 'a terminal was opened' )
	assert.strictEqual( terminal.options.cwd.path, '/work/demo' )
	assert.deepStrictEqual( terminal.sent, [ 'claude --resume abc123' ] )

	extension.deactivate()
} )

test( 'an unsafe session id never reaches a terminal', async () => {
	stub.state.terminals.length = 0
	stub.state.errors.length = 0
	stub.state.warnings.length = 0

	await stub.state.commands.get( 'claudeSessionSearch.resumeSession' )( 'abc; rm -rf /' )

	assert.strictEqual( stub.state.terminals.length, 0 )
	assert.ok( stub.state.warnings.length || stub.state.errors.length )
} )

test( 'commands are registered on activation', () => {
	for ( const name of [
		'claudeSessionSearch.refresh',
		'claudeSessionSearch.focusSearch',
		'claudeSessionSearch.openSession',
		'claudeSessionSearch.resumeSession',
	] ) {
		assert.ok( stub.state.commands.has( name ), name + ' is registered' )
	}
} )
