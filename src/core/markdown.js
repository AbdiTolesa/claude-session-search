'use strict'

/**
 * A deliberately tiny reader for the one piece of structure the viewer needs:
 * fenced code blocks. Everything else stays prose and is rendered as a text
 * node, so no HTML in a session can become HTML on the page.
 */

const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(\S*)[^\n]*$/

/**
 * Split text into prose and fenced code segments.
 *
 * A fence that is never closed runs to the end of the text, which is what a
 * reader sees in a transcript that was cut short.
 *
 * @param {string} text
 * @returns {Array<{type:'prose'|'code',text:string,language?:string}>}
 */
function splitCodeBlocks( text ) {
	const source = String( text == null ? '' : text )
	if ( ! source ) {
		return []
	}

	const lines = source.split( '\n' )
	const out = []
	let prose = []
	let index = 0

	const flushProse = () => {
		const joined = prose.join( '\n' ).replace( /^\n+|\n+$/g, '' )
		if ( joined.trim() ) {
			out.push( { type: 'prose', text: joined } )
		}
		prose = []
	}

	while ( index < lines.length ) {
		const open = OPEN_FENCE.exec( lines[ index ] )
		if ( ! open ) {
			prose.push( lines[ index ] )
			index++
			continue
		}

		const marker = open[ 1 ]
		const closing = new RegExp( '^ {0,3}' + marker[ 0 ] + '{' + marker.length + ',}[ \\t]*$' )
		const body = []
		let cursor = index + 1
		let closed = false

		while ( cursor < lines.length ) {
			if ( closing.test( lines[ cursor ] ) ) {
				closed = true
				break
			}
			body.push( lines[ cursor ] )
			cursor++
		}

		// A lone fence at the very end is just text, not an empty block.
		if ( ! closed && ! body.length ) {
			prose.push( lines[ index ] )
			index++
			continue
		}

		flushProse()
		out.push( {
			type: 'code',
			language: open[ 2 ] || '',
			text: body.join( '\n' ).replace( /\n+$/, '' ),
		} )
		index = closed ? cursor + 1 : cursor
	}

	flushProse()
	return out
}

module.exports = { splitCodeBlocks }
