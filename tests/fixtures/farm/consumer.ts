import { defineConfig, type JsPlugin } from '@farmfe/core'
import farm from 'dictasset/farm'

// An unresolved optional peer in unplugin's declarations can turn the return type into any.
type FarmPlugin = ReturnType<typeof farm>
const plugin: 0 extends 1 & FarmPlugin ? never : JsPlugin = farm({ previous: ['old'] })
defineConfig({ plugins: [plugin] })
