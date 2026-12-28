'use strict'

/**
 * Builders for invented session data. Nothing here comes from a real
 * transcript: the fixtures are written by hand so the repository holds no
 * private conversation content.
 */

let clock = Date.parse( '2025-03-01T10:00:00.000Z' )

function nextTs() {
	clock += 60000
	return new Date( clock ).toISOString()
}

function resetClock( iso = '2025-03-01T10:00:00.000Z' ) {
	clock = Date.parse( iso )
}

function user( content, extra = {} ) {
	return JSON.stringify( {
		type: 'user',
		uuid: 'u-' + Math.random().toString( 16 ).slice( 2, 10 ),
		timestamp: nextTs(),
		cwd: '/work/demo',
		gitBranch: 'main',
		isSidechain: false,
		message: {
			role: 'user',
			content: typeof content === 'string' ? [ { type: 'text', text: content } ] : content,
		},
		...extra,
	} )
}

function assistant( content, extra = {} ) {
	return JSON.stringify( {
		type: 'assistant',
		uuid: 'a-' + Math.random().toString( 16 ).slice( 2, 10 ),
		timestamp: nextTs(),
		cwd: '/work/demo',
		gitBranch: 'main',
		isSidechain: false,
		message: {
			id: extra.messageId || 'msg_' + Math.random().toString( 16 ).slice( 2, 10 ),
			role: 'assistant',
			content: typeof content === 'string' ? [ { type: 'text', text: content } ] : content,
		},
		...extra,
	} )
}

function toolResult( text ) {
	return user( [ { type: 'tool_result', tool_use_id: 'tu_1', content: text } ] )
}

function line( object ) {
	return JSON.stringify( object )
}

function session( lines ) {
	return lines.join( '\n' ) + '\n'
}

module.exports = { user, assistant, toolResult, line, session, nextTs, resetClock }
