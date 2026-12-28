'use strict'

const test = require( 'node:test' )
const assert = require( 'node:assert' )
const { splitCodeBlocks } = require( '../src/core/markdown' )

test( 'separates a fenced block from the prose around it', () => {
	assert.deepStrictEqual(
		splitCodeBlocks( 'intro text\n\n```js\nconst a = 1\n```\n\ntail' ),
		[
			{ type: 'prose', text: 'intro text' },
			{ type: 'code', language: 'js', text: 'const a = 1' },
			{ type: 'prose', text: 'tail' },
		]
	)
} )

test( 'text without fences is one piece of prose', () => {
	assert.deepStrictEqual( splitCodeBlocks( 'no fences here' ), [
		{ type: 'prose', text: 'no fences here' },
	] )
	assert.deepStrictEqual( splitCodeBlocks( '' ), [] )
} )

test( 'an unclosed fence runs to the end', () => {
	assert.deepStrictEqual( splitCodeBlocks( 'before\n```sh\necho hi\necho there' ), [
		{ type: 'prose', text: 'before' },
		{ type: 'code', language: 'sh', text: 'echo hi\necho there' },
	] )
} )

test( 'handles several blocks and tilde fences', () => {
	const parts = splitCodeBlocks( '```\nfirst\n```\nmiddle\n~~~python\nsecond\n~~~' )
	assert.deepStrictEqual( parts.map( ( p ) => p.type ), [ 'code', 'prose', 'code' ] )
	assert.strictEqual( parts[ 0 ].text, 'first' )
	assert.strictEqual( parts[ 0 ].language, '' )
	assert.strictEqual( parts[ 2 ].language, 'python' )
	assert.strictEqual( parts[ 2 ].text, 'second' )
} )

test( 'a longer fence may appear inside a block', () => {
	const parts = splitCodeBlocks( '````md\n```js\nnested\n```\n````' )
	assert.strictEqual( parts.length, 1 )
	assert.strictEqual( parts[ 0 ].type, 'code' )
	assert.strictEqual( parts[ 0 ].text, '```js\nnested\n```' )
} )

test( 'a stray fence at the very end stays prose', () => {
	assert.deepStrictEqual( splitCodeBlocks( 'some words\n```' ), [
		{ type: 'prose', text: 'some words\n```' },
	] )
} )

test( 'keeps blank lines inside a block', () => {
	const parts = splitCodeBlocks( '```\na\n\nb\n```' )
	assert.strictEqual( parts[ 0 ].text, 'a\n\nb' )
} )
