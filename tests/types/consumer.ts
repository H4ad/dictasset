import { buildDictionaries } from 'dictasset'
import vite from 'dictasset/vite'
import rollup from 'dictasset/rollup'
import rolldown from 'dictasset/rolldown'
import webpack from 'dictasset/webpack'
import rspack from 'dictasset/rspack'
import rsbuild from 'dictasset/rsbuild'
import farm from 'dictasset/farm'
import bun from 'dictasset/bun'
import esbuild from 'dictasset/esbuild'
import parcelReporter from 'dictasset/parcel'
import { defineConfig } from 'vite'
import { defineConfig as defineRsbuild } from '@rsbuild/core'
import { defineConfig as defineFarm } from '@farmfe/core'
import { build } from 'esbuild'
import { rollup as createRollup } from 'rollup'
import { rolldown as createRolldown } from 'rolldown'
import runWebpack from 'webpack'
import { rspack as runRspack } from '@rspack/core'
import { createServer } from 'node:http'
import { createNodeHandler } from 'dictasset/node'
import { expressMiddleware } from 'dictasset/express'
import { koaMiddleware } from 'dictasset/koa'
import { honoMiddleware } from 'dictasset/hono'
import { fastifyPlugin } from 'dictasset/fastify'
import { h3Middleware } from 'dictasset/h3'
import { h3Middleware as h3v2 } from 'dictasset/h3-v2'
import { hapiPlugin } from 'dictasset/hapi'
import { elysiaHandler } from 'dictasset/elysia'
import { createFetchHandler } from 'dictasset/fetch'
import { installNestAssets } from 'dictasset/nest'
import type { INestApplication } from '@nestjs/common'
import express from 'express'
import Koa from 'koa'
import { Hono } from 'hono'
import fastify from 'fastify'
import hapi from '@hapi/hapi'
import { createApp } from 'h3'
import { H3 } from 'h3-v2'
import { Elysia } from 'elysia'

const options = { previous: ['old'] }
defineConfig({ plugins: [vite(options)] })
defineRsbuild({ plugins: [rsbuild(options)] })
defineFarm({ plugins: [farm(options)] })
build({ plugins: [esbuild(options)] })
createRollup({ plugins: [rollup(options)] })
createRolldown({ plugins: [rolldown(options)] })
runWebpack({ plugins: [webpack(options)] })
runRspack({ plugins: [rspack(options)] })
bun(options)
parcelReporter(options)

const assets = { root: 'dist', publicBase: '/ui/' }
createServer(await createNodeHandler(assets))
express().use(await expressMiddleware(assets))
new Koa().use(await koaMiddleware(assets))
new Hono().use(await honoMiddleware(assets))
fastify().register(fastifyPlugin, assets)
hapi.server().register({ plugin: hapiPlugin, options: assets })
createApp().use(await h3Middleware(assets))
new H3().use(await h3v2(assets))
new Elysia().get('/ui/*', await elysiaHandler(assets))

declare const app: INestApplication
await installNestAssets(app, assets)

const handle = await createFetchHandler(assets)
await handle(new Request('https://example.com/ui/app.js'))

const manifest = await buildDictionaries({
  outDir: 'out',
  identify: path =>
    path.endsWith('.css')
      ? { family: 'styles', match: '*.css', destination: 'style' }
      : null,
})
manifest.assets[0]?.variants.map(v => v.dictionary)
