'use strict'

/**
 * A very small DOM, enough to run the two front-end scripts in plain Node.
 * It has no innerHTML on purpose: if a script ever tried to build markup from
 * session text, it could not do it here, and the tests would notice.
 */

const vm = require( 'node:vm' )
const fs = require( 'node:fs' )

class ClassList {
	constructor() {
		this.set = new Set()
	}
	add( ...names ) {
		names.forEach( ( name ) => this.set.add( name ) )
	}
	contains( name ) {
		return this.set.has( name )
	}
	toString() {
		return Array.from( this.set ).join( ' ' )
	}
}

class Node {
	constructor( document, tagName ) {
		this.ownerDocument = document
		this.tagName = String( tagName ).toUpperCase()
		this.children = []
		this.listeners = new Map()
		this.classList = new ClassList()
		this.attributes = {}
		this._id = ''
		this._text = null
		this.type = ''
		this.title = ''
		this.tabIndex = 0
		this.open = false
	}

	get id() {
		return this._id
	}

	set id( value ) {
		this._id = value
		this.ownerDocument.byId.set( value, this )
	}

	get className() {
		return this.classList.toString()
	}

	set className( value ) {
		this.classList = new ClassList()
		String( value )
			.split( /\s+/ )
			.filter( Boolean )
			.forEach( ( name ) => this.classList.add( name ) )
	}

	get textContent() {
		if ( this._text !== null ) {
			return this._text
		}
		return this.children.map( ( child ) => child.textContent ).join( '' )
	}

	set textContent( value ) {
		this.children = []
		this._text = String( value )
	}

	appendChild( child ) {
		if ( child && child.isFragment ) {
			child.children.forEach( ( node ) => this.appendChild( node ) )
			child.children = []
			return child
		}
		this._text = null
		child.parentNode = this
		this.children.push( child )
		return child
	}

	setAttribute( name, value ) {
		this.attributes[ name ] = String( value )
	}

	addEventListener( name, handler ) {
		if ( ! this.listeners.has( name ) ) {
			this.listeners.set( name, [] )
		}
		this.listeners.get( name ).push( handler )
	}

	dispatch( name, event = {} ) {
		const handlers = this.listeners.get( name ) || []
		handlers.forEach( ( handler ) =>
			handler( Object.assign( { stopPropagation() {}, preventDefault() {} }, event ) )
		)
	}

	focus() {
		this.focused = true
	}

	select() {
		this.selected = true
	}

	scrollIntoView() {
		this.scrolledIntoView = true
	}

	/** Every descendant with the given class. */
	find( className ) {
		const out = []
		const walk = ( node ) => {
			if ( node.classList && node.classList.contains( className ) ) {
				out.push( node )
			}
			( node.children || [] ).forEach( walk )
		}
		walk( this )
		return out
	}

	/** Every descendant with the given tag name. */
	findTag( tagName ) {
		const wanted = tagName.toUpperCase()
		const out = []
		const walk = ( node ) => {
			if ( node.tagName === wanted ) {
				out.push( node )
			}
			( node.children || [] ).forEach( walk )
		}
		walk( this )
		return out
	}
}

class TextNode {
	constructor( text ) {
		this.tagName = '#text'
		this.children = []
		this._text = String( text )
	}
	get textContent() {
		return this._text
	}
}

class SelectNode extends Node {
	constructor( document ) {
		super( document, 'select' )
		this.value = ''
	}
	get options() {
		return this.children
	}
	remove( index ) {
		this.children.splice( index, 1 )
	}
}

function createDocument() {
	const document = {
		byId: new Map(),
		createElement( tagName ) {
			const node = tagName === 'select' ? new SelectNode( document ) : new Node( document, tagName )
			return node
		},
		createTextNode( text ) {
			return new TextNode( text )
		},
		createDocumentFragment() {
			const fragment = new Node( document, 'fragment' )
			fragment.isFragment = true
			return fragment
		},
		getElementById( id ) {
			return document.byId.get( id ) || null
		},
	}
	return document
}

/**
 * Run one of the media scripts against a stub document.
 *
 * @param {string} file Absolute path of the script.
 * @param {object} options `{ elements, data, prepare }`
 * @returns {object} `{ document, posted, state, sendMessage }`
 */
function run( file, options = {} ) {
	const document = createDocument()
	const posted = []
	let state = {}
	const windowListeners = new Map()

	for ( const [ id, tagName ] of Object.entries( options.elements || {} ) ) {
		const node = document.createElement( tagName )
		node.id = id
	}

	if ( typeof options.prepare === 'function' ) {
		options.prepare( document )
	}

	if ( options.data !== undefined ) {
		const data = document.createElement( 'script' )
		data.id = 'session-data'
		data.textContent = JSON.stringify( options.data )
	}

	const context = {
		document,
		navigator: { platform: 'MacIntel', clipboard: { writeText: () => Promise.resolve() } },
		console,
		setTimeout,
		clearTimeout,
		acquireVsCodeApi: () => ( {
			// postMessage serialises, and objects built inside the sandbox have
			// their own prototypes, so hand the test plain data.
			postMessage: ( message ) => posted.push( JSON.parse( JSON.stringify( message ) ) ),
			getState: () => state,
			setState: ( value ) => {
				state = value
			},
		} ),
		window: {
			addEventListener( name, handler ) {
				if ( ! windowListeners.has( name ) ) {
					windowListeners.set( name, [] )
				}
				windowListeners.get( name ).push( handler )
			},
		},
	}
	context.globalThis = context

	vm.runInNewContext( fs.readFileSync( file, 'utf8' ), context, { filename: file } )

	return {
		document,
		posted,
		getState: () => state,
		sendMessage( message ) {
			( windowListeners.get( 'message' ) || [] ).forEach( ( handler ) => handler( { data: message } ) )
		},
	}
}

module.exports = { run, createDocument }
