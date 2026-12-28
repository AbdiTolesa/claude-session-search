'use strict'

/**
 * Locating Claude Code's session files on disk.
 *
 * Sessions live at:
 *   <configDir>/projects/<encoded-project-path>/<session-id>.jsonl
 *
 * where <configDir> is CLAUDE_CONFIG_DIR if set, otherwise ~/.claude.
 *
 * Subagent transcripts live one level deeper, at
 *   <configDir>/projects/<encoded>/<session-id>/subagents/<id>.jsonl
 * and are deliberately not listed: they belong to a parent session.
 */

const os = require( 'os' )
const path = require( 'path' )
const fsp = require( 'fs' ).promises

/** Session ids we are willing to pass to a shell. */
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/**
 * @param {string} [override] A user-configured config directory.
 * @param {object} [env] Environment to read CLAUDE_CONFIG_DIR from.
 * @returns {string} Absolute path of the Claude config directory.
 */
function configDir( override, env = process.env ) {
	const chosen = ( override && override.trim() ) || ( env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim() )
	if ( chosen ) {
		return path.resolve( expandHome( chosen ) )
	}
	return path.join( os.homedir(), '.claude' )
}

function expandHome( p ) {
	if ( p === '~' ) {
		return os.homedir()
	}
	if ( p.startsWith( '~/' ) || p.startsWith( '~\\' ) ) {
		return path.join( os.homedir(), p.slice( 2 ) )
	}
	return p
}

/**
 * @param {string} [override]
 * @param {object} [env]
 * @returns {string} Absolute path of the projects directory.
 */
function projectsDir( override, env ) {
	return path.join( configDir( override, env ), 'projects' )
}

/**
 * @param {unknown} id
 * @returns {boolean} True when the id is safe to interpolate into a command.
 */
function isSafeSessionId( id ) {
	return typeof id === 'string' && SESSION_ID_RE.test( id )
}

/**
 * Best-effort reconstruction of a project path from its encoded folder name.
 * Encoding replaces path separators with "-", which is lossy (a real dash and
 * a separator look alike), so this is only a fallback: the parser prefers the
 * `cwd` recorded inside the session file.
 *
 * @param {string} dirName
 * @returns {string}
 */
function decodeProjectDirName( dirName ) {
	if ( ! dirName.startsWith( '-' ) ) {
		return dirName
	}
	return dirName.replace( /-/g, '/' )
}

/**
 * A short, human label for a project path.
 *
 * @param {string} projectPath
 * @returns {string}
 */
function projectLabel( projectPath ) {
	if ( ! projectPath ) {
		return 'Unknown project'
	}
	const trimmed = projectPath.replace( /[\\/]+$/, '' )
	const base = trimmed.split( /[\\/]/ ).filter( Boolean ).pop()
	return base || trimmed
}

/**
 * List every top-level session file under the projects directory.
 *
 * Missing or unreadable directories yield an empty list rather than throwing:
 * a fresh machine simply has no sessions yet.
 *
 * @param {string} dir Projects directory.
 * @returns {Promise<Array<{id:string,file:string,projectDirName:string,size:number,mtimeMs:number}>>}
 */
async function listSessionFiles( dir ) {
	let projectDirs
	try {
		projectDirs = await fsp.readdir( dir, { withFileTypes: true } )
	} catch ( err ) {
		return []
	}

	const out = []
	for ( const entry of projectDirs ) {
		if ( ! entry.isDirectory() ) {
			continue
		}
		const projectPath = path.join( dir, entry.name )
		let files
		try {
			files = await fsp.readdir( projectPath, { withFileTypes: true } )
		} catch ( err ) {
			continue
		}
		for ( const file of files ) {
			if ( ! file.isFile() || ! file.name.endsWith( '.jsonl' ) ) {
				continue
			}
			const id = file.name.slice( 0, -'.jsonl'.length )
			const full = path.join( projectPath, file.name )
			let stat
			try {
				stat = await fsp.stat( full )
			} catch ( err ) {
				continue
			}
			out.push( {
				id,
				file: full,
				projectDirName: entry.name,
				size: stat.size,
				mtimeMs: stat.mtimeMs,
			} )
		}
	}
	return out
}

module.exports = {
	configDir,
	projectsDir,
	listSessionFiles,
	isSafeSessionId,
	decodeProjectDirName,
	projectLabel,
	SESSION_ID_RE,
}
