'use strict'

/**
 * An in-memory index of parsed sessions, refreshed incrementally.
 *
 * Files are re-read only when their size or modified time changed, so a
 * refresh while the panel is open costs a directory listing and a few stats.
 * Everything here is read-only: nothing writes to the session files.
 */

const fsp = require( 'fs' ).promises
const { listSessionFiles, projectsDir } = require( './paths' )
const { parseSession } = require( './parser' )

class SessionIndex {
	/**
	 * @param {object} options
	 * @param {string} [options.dir] Projects directory. Defaults to the usual one.
	 * @param {number} [options.maxFileBytes] Skip files larger than this. Most
	 *   of a transcript is tool output and bookkeeping that the parser drops,
	 *   so even a very large file costs little; the limit is only a guard.
	 */
	constructor( options = {} ) {
		this.dir = options.dir || projectsDir()
		this.maxFileBytes = options.maxFileBytes || 512 * 1024 * 1024
		/** @type {Map<string, {size:number,mtimeMs:number,session:object}>} */
		this.cache = new Map()
		/** @type {Array<object>} */
		this.sessions = []
		/** @type {Array<{file:string,size:number}>} Files passed over for being too big. */
		this.skipped = []
		this.lastError = null
		this.lastRefreshAt = 0
	}

	/**
	 * Re-read what changed and rebuild the session list.
	 *
	 * @returns {Promise<{sessions:Array<object>,parsed:number,removed:number,failed:number}>}
	 */
	async refresh() {
		let files
		try {
			files = await listSessionFiles( this.dir )
		} catch ( err ) {
			this.lastError = err
			return { sessions: this.sessions, parsed: 0, removed: 0, failed: 0, skipped: 0 }
		}

		const seen = new Set()
		let parsed = 0
		let failed = 0
		this.skipped = []

		for ( const file of files ) {
			seen.add( file.file )
			if ( file.size > this.maxFileBytes ) {
				this.skipped.push( { file: file.file, size: file.size } )
				continue
			}
			const cached = this.cache.get( file.file )
			if ( cached && cached.size === file.size && cached.mtimeMs === file.mtimeMs ) {
				continue
			}
			let text
			try {
				text = await fsp.readFile( file.file, 'utf8' )
			} catch ( err ) {
				failed++
				continue
			}
			let session
			try {
				session = parseSession( text, {
					id: file.id,
					file: file.file,
					projectDirName: file.projectDirName,
					mtimeMs: file.mtimeMs,
				} )
			} catch ( err ) {
				failed++
				continue
			}
			this.cache.set( file.file, { size: file.size, mtimeMs: file.mtimeMs, session } )
			parsed++
		}

		let removed = 0
		for ( const key of Array.from( this.cache.keys() ) ) {
			if ( ! seen.has( key ) ) {
				this.cache.delete( key )
				removed++
			}
		}

		this.sessions = Array.from( this.cache.values() )
			.map( ( entry ) => entry.session )
			.filter( ( session ) => session.messageCount > 0 )
			.sort( ( a, b ) => b.updatedAt - a.updatedAt )
		this.lastError = null
		this.lastRefreshAt = Date.now()

		return { sessions: this.sessions, parsed, removed, failed, skipped: this.skipped.length }
	}

	/**
	 * @param {string} id
	 * @returns {object|undefined}
	 */
	get( id ) {
		return this.sessions.find( ( session ) => session.id === id )
	}

	/**
	 * Distinct projects, most recently used first.
	 *
	 * @returns {Array<{path:string,name:string,count:number}>}
	 */
	projects() {
		const byPath = new Map()
		for ( const session of this.sessions ) {
			const key = session.projectPath || ''
			const entry = byPath.get( key )
			if ( entry ) {
				entry.count++
			} else {
				byPath.set( key, { path: key, name: session.projectName, count: 1 } )
			}
		}
		return Array.from( byPath.values() ).sort( ( a, b ) => a.name.localeCompare( b.name ) )
	}
}

module.exports = { SessionIndex }
