'use strict'

const test = require( 'node:test' )
const assert = require( 'node:assert' )
const { parseQuery, searchSessions, matchSession, highlightRanges } = require( '../src/core/search' )
const { parseSession } = require( '../src/core/parser' )
const { user, assistant, session, resetClock } = require( './helpers' )

// `build` is a function so the fixture clock is set before the lines are made.
function make( meta, build ) {
	resetClock( meta.at )
	return parseSession( session( build() ), meta )
}

const sessions = [
	make( { id: 'one', at: '2025-03-01T10:00:00.000Z' }, () => [
		user( 'the redirect loop keeps happening' ),
		assistant( 'Check the canonical URL first.' ),
	] ),
	make( { id: 'two', at: '2025-04-01T10:00:00.000Z' }, () => [
		user( 'how do I write a unit test?' ),
		assistant( 'Start with a redirect-free fixture.' ),
	] ),
	make( { id: 'three', at: '2025-05-01T10:00:00.000Z' }, () => [
		user( 'nothing relevant here' ),
		assistant( 'Indeed.' ),
	] ),
]

test( 'splits a query into words and quoted phrases', () => {
	const terms = parseQuery( '  redirect "canonical url"  loop ' )
	assert.deepStrictEqual(
		terms.map( ( t ) => [ t.text, t.phrase ] ),
		[ [ 'redirect', false ], [ 'canonical url', true ], [ 'loop', false ] ]
	)
	assert.deepStrictEqual( parseQuery( '' ), [] )
	assert.deepStrictEqual( parseQuery( '   ' ), [] )
} )

test( 'an empty query returns every session, newest first', () => {
	const results = searchSessions( sessions, { text: '' } )
	assert.deepStrictEqual( results.map( ( r ) => r.id ), [ 'three', 'two', 'one' ] )
} )

test( 'several words must all appear in the session', () => {
	assert.deepStrictEqual( searchSessions( sessions, { text: 'redirect loop' } ).map( ( r ) => r.id ), [ 'one' ] )
	assert.deepStrictEqual( searchSessions( sessions, { text: 'redirect' } ).map( ( r ) => r.id ).sort(), [ 'one', 'two' ] )
	assert.deepStrictEqual( searchSessions( sessions, { text: 'redirect unicorn' } ), [] )
} )

test( 'a quoted phrase matches only that exact run of words', () => {
	assert.strictEqual( searchSessions( sessions, { text: '"canonical url"' } ).length, 1 )
	assert.strictEqual( searchSessions( sessions, { text: '"url canonical"' } ).length, 0 )
} )

test( 'matching ignores case', () => {
	assert.strictEqual( searchSessions( sessions, { text: 'REDIRECT Loop' } ).length, 1 )
} )

test( 'snippet ranges point at the matched words', () => {
	const results = searchSessions( sessions, { text: 'canonical' } )
	const snippet = results[ 0 ].snippets[ 0 ]
	assert.ok( snippet.ranges.length > 0 )
	for ( const [ start, end ] of snippet.ranges ) {
		assert.strictEqual( snippet.text.slice( start, end ).toLowerCase(), 'canonical' )
	}
} )

test( 'snippet ranges stay correct when whitespace is collapsed', () => {
	const padded = make( { id: 'pad' }, () => [
		user( 'line one\n\n\n    spaced   out    keyword   here\n\n' ),
	] )
	const match = matchSession( padded, parseQuery( 'keyword' ) )
	const snippet = match.snippets[ 0 ]
	for ( const [ start, end ] of snippet.ranges ) {
		assert.strictEqual( snippet.text.slice( start, end ), 'keyword' )
	}
	assert.ok( ! /\s{2}/.test( snippet.text ) )
} )

test( 'a title match counts even when the body does not mention the words', () => {
	const titled = make( { id: 'titled' }, () => [ user( 'body text' ) ] )
	titled.title = 'Redirect handling'
	titled.haystack = ( titled.title + '\n' + titled.texts.join( '\n' ) ).toLowerCase()
	const results = searchSessions( [ titled ], { text: 'redirect' } )
	assert.strictEqual( results.length, 1 )
	assert.deepStrictEqual( results[ 0 ].titleRanges, [ [ 0, 8 ] ] )
} )

test( 'filters by project and by date', () => {
	const withProjects = [
		make( { id: 'a' }, () => [ user( 'alpha work' ) ] ),
		make( { id: 'b' }, () => [ user( 'beta work' ) ] ),
	]
	withProjects[ 0 ].projectPath = '/work/alpha'
	withProjects[ 1 ].projectPath = '/work/beta'

	assert.deepStrictEqual(
		searchSessions( withProjects, { project: '/work/beta' } ).map( ( r ) => r.id ),
		[ 'b' ]
	)

	const cutoff = Date.parse( '2025-04-15T00:00:00.000Z' )
	assert.deepStrictEqual(
		searchSessions( sessions, { since: cutoff } ).map( ( r ) => r.id ),
		[ 'three' ]
	)
} )

test( 'a session whose words match only hidden text is not a result', () => {
	const hidden = make( { id: 'hidden' }, () => [
		user( 'visible words' ),
		assistant( [ { type: 'thinking', thinking: 'secret marker' } ] ),
	] )
	assert.strictEqual( searchSessions( [ hidden ], { text: 'secret' } ).length, 0 )
} )

test( 'ranks a title match above a passing mention', () => {
	// The term appears only in the body: the title comes from the first message.
	const mention = make( { id: 'mention' }, () => [
		user( 'tell me about the build' ),
		assistant( 'a passing mention of widgets somewhere' ),
	] )
	const titled = make( { id: 'titled' }, () => [ user( 'unrelated body' ) ] )
	titled.title = 'Widgets everywhere'
	titled.haystack = ( titled.title + '\n' + titled.texts.join( '\n' ) ).toLowerCase()

	const results = searchSessions( [ mention, titled ], { text: 'widgets' } )
	assert.strictEqual( results[ 0 ].id, 'titled' )
} )

test( 'highlight ranges cover every occurrence', () => {
	const ranges = highlightRanges( 'cat and cat and dog', parseQuery( 'cat dog' ) )
	assert.deepStrictEqual( ranges, [ [ 0, 3 ], [ 8, 11 ], [ 16, 19 ] ] )
} )

test( 'regex characters in a query are treated as plain text', () => {
	const tricky = make( { id: 'tricky' }, () => [ user( 'the cost is $5.00 (a bargain) [really]' ) ] )
	assert.strictEqual( searchSessions( [ tricky ], { text: '$5.00' } ).length, 1 )
	assert.strictEqual( searchSessions( [ tricky ], { text: '(a bargain)' } ).length, 1 )
	assert.strictEqual( searchSessions( [ tricky ], { text: '[really]' } ).length, 1 )

	// `.*` is a literal dot with a wildcard after it, not "match anything".
	const plain = make( { id: 'plain' }, () => [ user( 'no punctuation at all here' ) ] )
	assert.strictEqual( searchSessions( [ plain ], { text: '.*' } ).length, 0 )
	assert.strictEqual( searchSessions( [ tricky ], { text: 'a.b' } ).length, 0 )
} )

test( 'a term matches whole words, not pieces of longer ones', () => {
	const theme = make( { id: 'theme' }, () => [
		user( 'upgrading to Divi 5 next week' ),
		assistant( 'The divider block and divide helper both change.' ),
	] )
	const other = make( { id: 'other' }, () => [
		user( 'add a divider between the columns' ),
		assistant( 'You can divide the row in two.' ),
	] )

	// The reported problem: "divi 5" must not be drawn to divider/divide.
	assert.deepStrictEqual(
		searchSessions( [ theme, other ], { text: 'divi 5' } ).map( ( r ) => r.id ),
		[ 'theme' ]
	)
	assert.deepStrictEqual(
		searchSessions( [ theme, other ], { text: 'divi' } ).map( ( r ) => r.id ),
		[ 'theme' ]
	)
	assert.strictEqual( searchSessions( [ other ], { text: 'divi' } ).length, 0 )

	// Highlighting follows the same rule.
	const snippets = searchSessions( [ theme ], { text: 'divi' } )[ 0 ].snippets
	for ( const snippet of snippets ) {
		for ( const [ start, end ] of snippet.ranges ) {
			assert.strictEqual( snippet.text.slice( start, end ).toLowerCase(), 'divi' )
		}
	}
} )

test( 'a number matches as its own word', () => {
	const sessions = [
		make( { id: 'five' }, () => [ user( 'Divi 5 is out' ) ] ),
		make( { id: 'fifty' }, () => [ user( 'Divi 50 themes and 5th place' ) ] ),
	]
	assert.deepStrictEqual( searchSessions( sessions, { text: '5' } ).map( ( r ) => r.id ), [ 'five' ] )
} )

test( 'a whole-word match may carry a common ending', () => {
	const sessions = [
		make( { id: 'plural' }, () => [ user( 'the redirects keep looping' ) ] ),
		make( { id: 'past' }, () => [ user( 'it redirected twice' ) ] ),
		make( { id: 'gerund' }, () => [ user( 'it is redirecting again' ) ] ),
		make( { id: 'unrelated' }, () => [ user( 'ask the redirector tool' ) ] ),
	]
	assert.deepStrictEqual(
		searchSessions( sessions, { text: 'redirect' } ).map( ( r ) => r.id ).sort(),
		[ 'gerund', 'past', 'plural' ]
	)
} )

test( 'a wildcard asks for the looser match', () => {
	const sessions = [
		make( { id: 'theme' }, () => [ user( 'Divi 5 is out' ) ] ),
		make( { id: 'block' }, () => [ user( 'a divider block' ) ] ),
		make( { id: 'inside' }, () => [ user( 'the subdivided row' ) ] ),
	]

	assert.deepStrictEqual(
		searchSessions( sessions, { text: 'divi*' } ).map( ( r ) => r.id ).sort(),
		[ 'block', 'theme' ]
	)
	assert.deepStrictEqual(
		searchSessions( sessions, { text: '*divi*' } ).map( ( r ) => r.id ).sort(),
		[ 'block', 'inside', 'theme' ]
	)
	assert.deepStrictEqual(
		searchSessions( sessions, { text: '*vided' } ).map( ( r ) => r.id ),
		[ 'inside' ]
	)
	assert.deepStrictEqual( parseQuery( 'divi*' )[ 0 ].text, 'divi' )
	assert.strictEqual( parseQuery( 'divi*' )[ 0 ].looseEnd, true )
	assert.deepStrictEqual( parseQuery( '*' ), [], 'a lone star has no word to look for' )
} )

test( 'a wildcard highlights the whole word it found', () => {
	const sessions = [ make( { id: 'block' }, () => [ user( 'a divider block' ) ] ) ]
	const snippet = searchSessions( sessions, { text: 'divi*' } )[ 0 ].snippets[ 0 ]
	assert.deepStrictEqual(
		snippet.ranges.map( ( [ start, end ] ) => snippet.text.slice( start, end ) ),
		[ 'divider' ]
	)
} )

test( 'a quoted phrase also matches on word boundaries', () => {
	const sessions = [
		make( { id: 'exact' }, () => [ user( 'check the canonical url first' ) ] ),
		make( { id: 'longer' }, () => [ user( 'check the canonical urlencoded value' ) ] ),
	]
	assert.deepStrictEqual(
		searchSessions( sessions, { text: '"canonical url"' } ).map( ( r ) => r.id ),
		[ 'exact' ]
	)
} )

test( 'words joined by punctuation are still separate words', () => {
	const sessions = [ make( { id: 'hyphen' }, () => [ user( 'the redirect-free fixture' ) ] ) ]
	assert.strictEqual( searchSessions( sessions, { text: 'redirect' } ).length, 1 )
	assert.strictEqual( searchSessions( sessions, { text: 'free' } ).length, 1 )
} )
