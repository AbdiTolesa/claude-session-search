'use strict'

/**
 * Shared webview helpers: nonce generation and the content security policy
 * every page in this extension uses.
 */

const crypto = require( 'crypto' )

function makeNonce() {
	return crypto.randomBytes( 16 ).toString( 'base64' ).replace( /[^A-Za-z0-9]/g, '' )
}

/**
 * A policy that allows only our own stylesheet and our own nonce'd script.
 * No remote origins, no images, no inline handlers: session text is written
 * into the page as text nodes, never as HTML.
 *
 * @param {object} webview
 * @param {string} nonce
 * @returns {string}
 */
function contentSecurityPolicy( webview, nonce ) {
	return [
		"default-src 'none'",
		`style-src ${ webview.cspSource }`,
		`script-src 'nonce-${ nonce }'`,
		`font-src ${ webview.cspSource }`,
	].join( '; ' )
}

module.exports = { makeNonce, contentSecurityPolicy }
