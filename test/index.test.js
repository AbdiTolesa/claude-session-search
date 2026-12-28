'use strict'

const test = require( 'node:test' )
const assert = require( 'node:assert' )
const fs = require( 'node:fs' )
const fsp = require( 'node:fs/promises' )
const os = require( 'node:os' )
const path = require( 'node:path' )

const { SessionIndex } = require( '../src/core/index' )
const { isSafeSessionId, projectLabel, configDir, decodeProjectDirName } = require( '../src/core/paths' )
const { user, assistant, session, resetClock } = require( './helpers' )

async function makeProjects() {
	const root = await fsp.mkdtemp( path.join( os.tmpdir(), 'session-search-test-' ) )
	const projects = path.join( root, 'projects' )
	await fsp.mkdir( projects )
	return { root, projects }
}

async function writeSession( projects, projectDir, id, lines ) {
	const dir = path.join( projects, projectDir )
	await fsp.mkdir( dir, { recursive: true } )
	resetClock()
	await fsp.writeFile( path.join( dir, id + '.jsonl' ), session( lines ) )
	return path.join( dir, id + '.jsonl' )
}

test( 'indexes sessions and lists their projects', async ( t ) => {
	const { root, projects } = await makeProjects()
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )

	await writeSession( projects, '-work-demo', 'aaa', [ user( 'hello there' ), assistant( 'hi' ) ] )
	await writeSession( projects, '-work-other', 'bbb', [
		user( 'second session', { cwd: '/work/other' } ),
		assistant( 'ok', { cwd: '/work/other' } ),
	] )

	const index = new SessionIndex( { dir: projects } )
	const result = await index.refresh()

	assert.strictEqual( result.parsed, 2 )
	assert.strictEqual( index.sessions.length, 2 )
	assert.deepStrictEqual( index.projects().map( ( p ) => p.name ), [ 'demo', 'other' ] )
	assert.ok( index.get( 'aaa' ) )
} )

test( 'leaves subagent transcripts out of the list', async ( t ) => {
	const { root, projects } = await makeProjects()
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )

	await writeSession( projects, '-work-demo', 'aaa', [ user( 'main session' ), assistant( 'ok' ) ] )
	await writeSession( projects, path.join( '-work-demo', 'aaa', 'subagents' ), 'sub', [
		user( 'subagent work' ),
		assistant( 'done' ),
	] )

	const index = new SessionIndex( { dir: projects } )
	await index.refresh()

	assert.deepStrictEqual( index.sessions.map( ( s ) => s.id ), [ 'aaa' ] )
} )

test( 're-reads only the files that changed', async ( t ) => {
	const { root, projects } = await makeProjects()
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )

	const file = await writeSession( projects, '-work-demo', 'aaa', [ user( 'first' ) ] )
	await writeSession( projects, '-work-demo', 'bbb', [ user( 'second' ) ] )

	const index = new SessionIndex( { dir: projects } )
	assert.strictEqual( ( await index.refresh() ).parsed, 2 )
	assert.strictEqual( ( await index.refresh() ).parsed, 0, 'nothing changed, nothing re-read' )

	resetClock()
	await fsp.writeFile( file, session( [ user( 'first' ), assistant( 'an added reply' ) ] ) )
	const after = await index.refresh()

	assert.strictEqual( after.parsed, 1 )
	assert.ok( index.get( 'aaa' ).haystack.includes( 'an added reply' ) )
} )

test( 'drops sessions whose file disappeared', async ( t ) => {
	const { root, projects } = await makeProjects()
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )

	const file = await writeSession( projects, '-work-demo', 'aaa', [ user( 'here' ) ] )
	await writeSession( projects, '-work-demo', 'bbb', [ user( 'also here' ) ] )

	const index = new SessionIndex( { dir: projects } )
	await index.refresh()
	await fsp.rm( file )
	const after = await index.refresh()

	assert.strictEqual( after.removed, 1 )
	assert.deepStrictEqual( index.sessions.map( ( s ) => s.id ), [ 'bbb' ] )
} )

test( 'a missing projects directory is simply empty', async () => {
	const index = new SessionIndex( { dir: path.join( os.tmpdir(), 'session-search-does-not-exist-' + Date.now() ) } )
	const result = await index.refresh()

	assert.deepStrictEqual( result.sessions, [] )
	assert.strictEqual( index.sessions.length, 0 )
} )

test( 'a file full of rubbish does not stop the others', async ( t ) => {
	const { root, projects } = await makeProjects()
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )

	await writeSession( projects, '-work-demo', 'good', [ user( 'readable' ), assistant( 'yes' ) ] )
	await fsp.writeFile( path.join( projects, '-work-demo', 'bad.jsonl' ), 'not json\n{\n\0\n' )

	const index = new SessionIndex( { dir: projects } )
	await index.refresh()

	assert.deepStrictEqual( index.sessions.map( ( s ) => s.id ), [ 'good' ] )
} )

test( 'reports files it passed over for being too large', async ( t ) => {
	const { root, projects } = await makeProjects()
	t.after( () => fs.rmSync( root, { recursive: true, force: true } ) )

	await writeSession( projects, '-work-demo', 'small', [ user( 'short one' ) ] )
	await writeSession( projects, '-work-demo', 'big', [ user( 'x'.repeat( 5000 ) ) ] )

	const index = new SessionIndex( { dir: projects, maxFileBytes: 2000 } )
	const result = await index.refresh()

	assert.strictEqual( result.skipped, 1 )
	assert.deepStrictEqual( index.sessions.map( ( s ) => s.id ), [ 'small' ] )
	assert.ok( index.skipped[ 0 ].file.endsWith( 'big.jsonl' ) )
} )

test( 'only safe session ids may reach a shell command', () => {
	assert.ok( isSafeSessionId( '70c7127f-3551-4505-b053-5cd75ccc09d6' ) )
	assert.ok( isSafeSessionId( 'abc_123.jsonl-ish' ) )

	assert.ok( ! isSafeSessionId( 'a b' ) )
	assert.ok( ! isSafeSessionId( 'a;rm -rf /' ) )
	assert.ok( ! isSafeSessionId( '$(whoami)' ) )
	assert.ok( ! isSafeSessionId( '`id`' ) )
	assert.ok( ! isSafeSessionId( '../../etc/passwd' ) )
	assert.ok( ! isSafeSessionId( '-leading-dash' ) )
	assert.ok( ! isSafeSessionId( '' ) )
	assert.ok( ! isSafeSessionId( 'a'.repeat( 200 ) ) )
	assert.ok( ! isSafeSessionId( null ) )
	assert.ok( ! isSafeSessionId( { } ) )
} )

test( 'reads the config directory from the environment', () => {
	assert.strictEqual( configDir( '', { CLAUDE_CONFIG_DIR: '/custom/claude' } ), '/custom/claude' )
	assert.strictEqual( configDir( '/explicit', { CLAUDE_CONFIG_DIR: '/custom/claude' } ), '/explicit' )
	assert.strictEqual( configDir( '', {} ), path.join( os.homedir(), '.claude' ) )
} )

test( 'labels projects by their folder name', () => {
	assert.strictEqual( projectLabel( '/work/demo' ), 'demo' )
	assert.strictEqual( projectLabel( '/work/demo/' ), 'demo' )
	assert.strictEqual( projectLabel( '' ), 'Unknown project' )
	assert.strictEqual( decodeProjectDirName( '-work-demo' ), '/work/demo' )
} )
