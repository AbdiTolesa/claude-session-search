'use strict'

const test = require( 'node:test' )
const assert = require( 'node:assert' )
const path = require( 'node:path' )
const { run } = require( './dom-stub' )

const PANEL = path.join( __dirname, '..', 'media', 'panel.js' )
const VIEWER = path.join( __dirname, '..', 'media', 'viewer.js' )

/** The panel's HTML ships with an "All projects" option already in place. */
function prepareSelects( document ) {
	const all = document.createElement( 'option' )
	all.value = ''
	all.textContent = 'All projects'
	document.getElementById( 'project' ).appendChild( all )
}

const panelElements = {
	search: 'input',
	project: 'select',
	since: 'select',
	refresh: 'button',
	results: 'main',
	status: 'p',
}

const sampleResults = {
	type: 'results',
	total: 2,
	shown: 1,
	hasQuery: true,
	projects: [
		{ path: '/work/demo', name: 'demo', count: 1 },
		{ path: '/other/demo', name: 'demo', count: 1 },
	],
	results: [
		{
			id: 'abc123',
			title: 'A redirect problem',
			titleRanges: [ [ 2, 10 ] ],
			projectName: 'demo',
			projectPath: '/work/demo',
			gitBranch: 'main',
			updatedAt: Date.parse( '2025-03-01T10:00:00.000Z' ),
			messageCount: 4,
			snippets: [
				{
					text: 'the redirect kept looping',
					ranges: [ [ 4, 12 ] ],
					role: 'user',
					messageIndex: 3,
					truncatedStart: true,
					truncatedEnd: true,
				},
			],
		},
	],
}

test( 'the panel tells the host it is ready', () => {
	const page = run( PANEL, { elements: panelElements, prepare: prepareSelects } )
	assert.deepStrictEqual( page.posted, [ { type: 'ready' } ] )
} )

test( 'the panel renders a result and highlights the matched words', () => {
	const page = run( PANEL, { elements: panelElements, prepare: prepareSelects } )
	page.sendMessage( sampleResults )

	const results = page.document.getElementById( 'results' )
	const items = results.find( 'result' )
	assert.strictEqual( items.length, 1 )

	const title = items[ 0 ].find( 'result-title' )[ 0 ]
	assert.strictEqual( title.textContent, 'A redirect problem' )
	const titleMarks = title.findTag( 'mark' ).map( ( m ) => m.textContent )
	assert.deepStrictEqual( titleMarks, [ 'redirect' ] )

	const snippet = items[ 0 ].find( 'snippet' )[ 0 ]
	assert.strictEqual( snippet.textContent, 'You: …the redirect kept looping…' )
	assert.deepStrictEqual( snippet.findTag( 'mark' ).map( ( m ) => m.textContent ), [ 'redirect' ] )

	const meta = items[ 0 ].find( 'meta' )[ 0 ]
	assert.match( meta.textContent, /demo · main · .+ · 4 messages/ )
	assert.strictEqual( page.document.getElementById( 'status' ).textContent, '1 matching session' )
} )

test( 'text that looks like markup stays text', () => {
	const page = run( PANEL, { elements: panelElements, prepare: prepareSelects } )
	const hostile = JSON.parse( JSON.stringify( sampleResults ) )
	hostile.results[ 0 ].title = '<img src=x onerror=alert(1)>'
	hostile.results[ 0 ].titleRanges = []
	hostile.results[ 0 ].snippets[ 0 ].text = '</div><script>alert(2)</script>'
	hostile.results[ 0 ].snippets[ 0 ].ranges = []
	page.sendMessage( hostile )

	const title = page.document.getElementById( 'results' ).find( 'result-title' )[ 0 ]
	assert.strictEqual( title.textContent, '<img src=x onerror=alert(1)>' )
	assert.strictEqual( title.children.length, 1 )
	assert.strictEqual( title.children[ 0 ].tagName, '#text', 'built as a text node, not markup' )
	assert.strictEqual( title.findTag( 'IMG' ).length, 0 )
	assert.strictEqual( page.document.getElementById( 'results' ).findTag( 'SCRIPT' ).length, 0 )
} )

test( 'clicking a result asks the host to open it at the matching message', () => {
	const page = run( PANEL, { elements: panelElements, prepare: prepareSelects } )
	page.sendMessage( sampleResults )
	page.posted.length = 0

	const item = page.document.getElementById( 'results' ).find( 'result' )[ 0 ]
	item.dispatch( 'click' )
	assert.deepStrictEqual( page.posted, [ { type: 'open', id: 'abc123', messageIndex: 3 } ] )

	page.posted.length = 0
	item.find( 'action' )[ 0 ].dispatch( 'click' )
	assert.deepStrictEqual( page.posted, [ { type: 'resume', id: 'abc123' } ] )
} )

test( 'project names that repeat are shown with their parent folder', () => {
	const page = run( PANEL, { elements: panelElements, prepare: prepareSelects } )
	page.sendMessage( sampleResults )

	const labels = page.document.getElementById( 'project' ).options.map( ( o ) => o.textContent )
	assert.deepStrictEqual( labels, [ 'All projects', 'work/demo (1)', 'other/demo (1)' ] )
} )

test( 'an empty list explains itself', () => {
	const page = run( PANEL, { elements: panelElements, prepare: prepareSelects } )
	page.sendMessage( { type: 'results', total: 0, shown: 0, hasQuery: false, projects: [], results: [] } )
	assert.strictEqual(
		page.document.getElementById( 'results' ).find( 'empty' )[ 0 ].textContent,
		'No Claude Code sessions found yet.'
	)

	page.sendMessage( { type: 'results', total: 7, shown: 0, hasQuery: true, projects: [], results: [] } )
	assert.strictEqual(
		page.document.getElementById( 'results' ).find( 'empty' )[ 0 ].textContent,
		'No sessions match.'
	)
} )

const sampleSession = {
	focusMessageIndex: 1,
	session: {
		id: 'abc123',
		title: 'A session',
		projectName: 'demo',
		projectPath: '/work/demo',
		gitBranch: 'main',
		startedAt: Date.parse( '2025-03-01T10:00:00.000Z' ),
		updatedAt: Date.parse( '2025-03-01T11:00:00.000Z' ),
		messages: [
			{
				index: 0,
				role: 'user',
				ts: Date.parse( '2025-03-01T10:00:00.000Z' ),
				blocks: [ { kind: 'prose', text: 'how do I <b>build</b> it?', ranges: [ [ 12, 17 ] ] } ],
			},
			{
				index: 1,
				role: 'assistant',
				ts: Date.parse( '2025-03-01T10:01:00.000Z' ),
				blocks: [
					{ kind: 'thinking', text: 'thinking about it', ranges: [] },
					{ kind: 'prose', text: 'Like this:', ranges: [] },
					{ kind: 'code', language: 'sh', text: 'npm run build', ranges: [ [ 8, 13 ] ] },
					{ kind: 'tool', text: 'Bash', ranges: [] },
				],
			},
			{ index: 2, role: 'notice', ts: 0, blocks: [ { kind: 'note', text: 'Conversation compacted' } ] },
		],
	},
}

test( 'the viewer renders messages, code blocks and a copy button', () => {
	const page = run( VIEWER, { elements: { root: 'div' }, data: sampleSession } )
	const root = page.document.getElementById( 'root' )

	const messages = root.find( 'message' )
	assert.strictEqual( messages.length, 2 )
	assert.ok( messages[ 0 ].classList.contains( 'message-user' ) )

	const code = root.find( 'code' )[ 0 ]
	assert.strictEqual( code.find( 'language' )[ 0 ].textContent, 'sh' )
	assert.strictEqual( code.findTag( 'CODE' )[ 0 ].textContent, 'npm run build' )
	assert.deepStrictEqual(
		code.findTag( 'CODE' )[ 0 ].findTag( 'mark' ).map( ( m ) => m.textContent ),
		[ 'build' ]
	)

	const copy = code.find( 'copy' )[ 0 ]
	assert.strictEqual( copy.textContent, 'Copy' )

	assert.strictEqual( root.find( 'tool' )[ 0 ].textContent, 'used Bash' )
	assert.strictEqual( root.find( 'notice' )[ 0 ].textContent, 'Conversation compacted' )
} )

test( 'the viewer scrolls to the message that matched', () => {
	const page = run( VIEWER, { elements: { root: 'div' }, data: sampleSession } )
	const focused = page.document.getElementById( 'message-1' )
	assert.ok( focused.scrolledIntoView )
	assert.ok( focused.classList.contains( 'focused' ) )
} )

test( 'the viewer keeps markup in a message as text', () => {
	const page = run( VIEWER, { elements: { root: 'div' }, data: sampleSession } )
	const prose = page.document.getElementById( 'root' ).find( 'prose' )[ 0 ]
	assert.strictEqual( prose.textContent, 'how do I <b>build</b> it?' )
	assert.strictEqual( prose.findTag( 'B' ).length, 0 )
	assert.deepStrictEqual( prose.findTag( 'mark' ).map( ( m ) => m.textContent ), [ 'build' ] )
} )

test( 'thinking is collapsed unless it holds a match', () => {
	const page = run( VIEWER, { elements: { root: 'div' }, data: sampleSession } )
	assert.strictEqual( page.document.getElementById( 'root' ).find( 'thinking' )[ 0 ].open, false )

	const matching = JSON.parse( JSON.stringify( sampleSession ) )
	matching.session.messages[ 1 ].blocks[ 0 ].ranges = [ [ 0, 8 ] ]
	const second = run( VIEWER, { elements: { root: 'div' }, data: matching } )
	assert.strictEqual( second.document.getElementById( 'root' ).find( 'thinking' )[ 0 ].open, true )
} )

test( 'the viewer asks the host to resume', () => {
	const page = run( VIEWER, { elements: { root: 'div' }, data: sampleSession } )
	page.document.getElementById( 'root' ).find( 'primary' )[ 0 ].dispatch( 'click' )
	assert.deepStrictEqual( page.posted, [ { type: 'resume' } ] )
} )

test( 'unreadable data does not break the page', () => {
	const page = run( VIEWER, { elements: { root: 'div' } } )
	assert.strictEqual( page.document.getElementById( 'root' ).textContent, '' )
} )
