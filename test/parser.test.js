'use strict'

const test = require( 'node:test' )
const assert = require( 'node:assert' )
const { parseSession, stripInjected, messageText } = require( '../src/core/parser' )
const { user, assistant, toolResult, line, session, resetClock } = require( './helpers' )

test( 'strips text Claude Code injects into user messages', () => {
	assert.strictEqual( stripInjected( '<system-reminder>be good</system-reminder>real words' ), 'real words' )
	assert.strictEqual( stripInjected( '<ide_opened_file>x.js</ide_opened_file>\n\nfix the bug' ), 'fix the bug' )
	assert.strictEqual( stripInjected( '<task-notification>done</task-notification>' ), '' )
} )

test( 'keeps the inner text of wrappers that hold the user\'s own words', () => {
	assert.strictEqual( stripInjected( '<command-name>/review</command-name>' ), '/review' )
	assert.strictEqual(
		stripInjected( 'see this: <pasted_content id="ab12">a stack trace</pasted_content id="ab12">' ),
		'see this: a stack trace'
	)
} )

test( 'reads a simple conversation', () => {
	resetClock()
	const text = session( [
		user( 'how do I rename a branch?' ),
		assistant( 'Use git branch -m.' ),
	] )
	const result = parseSession( text, { id: 'abc', projectDirName: '-work-demo' } )

	assert.strictEqual( result.messageCount, 2 )
	assert.strictEqual( result.messages[ 0 ].role, 'user' )
	assert.strictEqual( messageText( result.messages[ 0 ] ), 'how do I rename a branch?' )
	assert.strictEqual( result.projectPath, '/work/demo' )
	assert.strictEqual( result.projectName, 'demo' )
	assert.strictEqual( result.gitBranch, 'main' )
	assert.ok( result.startedAt > 0 && result.updatedAt >= result.startedAt )
} )

test( 'merges reply lines that share a message id', () => {
	resetClock()
	const text = session( [
		user( 'run the tests' ),
		assistant( 'Running them now.', { messageId: 'msg_same' } ),
		assistant( [ { type: 'tool_use', name: 'Bash', input: {} } ], { messageId: 'msg_same' } ),
		assistant( 'All green.', { messageId: 'msg_same' } ),
		assistant( 'Anything else?', { messageId: 'msg_other' } ),
	] )
	const result = parseSession( text, { id: 'abc' } )

	assert.strictEqual( result.messageCount, 3 )
	const merged = result.messages[ 1 ]
	assert.strictEqual( merged.blocks.length, 3 )
	assert.strictEqual( messageText( merged ), 'Running them now.\n\nAll green.' )
	assert.strictEqual( merged.blocks[ 1 ].type, 'tool' )
	assert.strictEqual( merged.blocks[ 1 ].text, 'Bash' )
} )

test( 'leaves out tool results, meta lines and subagent messages', () => {
	resetClock()
	const text = session( [
		user( 'check the logs' ),
		toolResult( 'ERROR: everything is on fire' ),
		user( 'caveat text', { isMeta: true } ),
		assistant( 'sidechain reply', { isSidechain: true } ),
		assistant( 'The logs look fine.' ),
	] )
	const result = parseSession( text, { id: 'abc' } )

	assert.strictEqual( result.messageCount, 2 )
	assert.ok( ! result.haystack.includes( 'on fire' ) )
	assert.ok( ! result.haystack.includes( 'caveat' ) )
	assert.ok( ! result.haystack.includes( 'sidechain' ) )
} )

test( 'keeps thinking out of the search text but in the transcript', () => {
	resetClock()
	const text = session( [
		user( 'hello' ),
		assistant( [
			{ type: 'thinking', thinking: 'pondering zebras' },
			{ type: 'text', text: 'Hello!' },
		] ),
	] )
	const result = parseSession( text, { id: 'abc' } )

	assert.ok( ! result.haystack.includes( 'zebras' ) )
	assert.strictEqual( result.messages[ 1 ].blocks[ 0 ].type, 'thinking' )
	assert.strictEqual( result.messages[ 1 ].blocks[ 0 ].text, 'pondering zebras' )
} )

test( 'prefers a custom title, then a generated one, then the first message', () => {
	resetClock()
	const base = [ user( 'first words here' ), assistant( 'ok' ) ]

	assert.strictEqual( parseSession( session( base ), {} ).title, 'first words here' )
	assert.strictEqual( parseSession( session( base ), {} ).titleSource, 'first-message' )

	const withAi = session( base.concat( [ line( { type: 'ai-title', aiTitle: 'Renaming branches' } ) ] ) )
	assert.strictEqual( parseSession( withAi, {} ).title, 'Renaming branches' )

	const withBoth = session(
		base.concat( [
			line( { type: 'ai-title', aiTitle: 'Renaming branches' } ),
			line( { type: 'custom-title', customTitle: 'Branch work' } ),
		] )
	)
	assert.strictEqual( parseSession( withBoth, {} ).title, 'Branch work' )
	assert.strictEqual( parseSession( withBoth, {} ).titleSource, 'custom' )
} )

test( 'falls back to a summary line from older transcripts', () => {
	resetClock()
	const text = session( [
		line( { type: 'summary', summary: 'Older format summary' } ),
		user( 'first words here' ),
	] )
	assert.strictEqual( parseSession( text, {} ).title, 'Older format summary' )
} )

test( 'skips lines it cannot read instead of failing', () => {
	resetClock()
	const text = [
		'{ not json at all',
		user( 'still here' ),
		'[1,2,3]',
		'',
		'null',
		assistant( 'and so am I' ),
	].join( '\n' )
	const result = parseSession( text, { id: 'abc' } )

	assert.strictEqual( result.messageCount, 2 )
	assert.strictEqual( result.skippedLines, 3 )
} )

test( 'survives an empty file', () => {
	const result = parseSession( '', { id: 'abc', mtimeMs: 1000 } )
	assert.strictEqual( result.messageCount, 0 )
	assert.strictEqual( result.title, 'Untitled session' )
	assert.strictEqual( result.updatedAt, 1000 )
} )

test( 'marks a compaction boundary', () => {
	resetClock()
	const text = session( [
		user( 'hello' ),
		line( { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted' } ),
		user( 'still going' ),
	] )
	const result = parseSession( text, {} )
	assert.strictEqual( result.messages[ 1 ].role, 'notice' )
	assert.strictEqual( result.messageCount, 2 )
} )
