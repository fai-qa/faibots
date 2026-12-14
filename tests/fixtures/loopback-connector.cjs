// A real MCP transport with synthetic tools. Only accepts loopback calls on the chosen ephemeral route.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createServer } = require('node:http')

async function localConnector(name, onList) {
  const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
  const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js')
  const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js')
  const path = '/' + randomUUID()
  const calls = []
  let requests = 0, failure
  const server = createServer(async (req, res) => {
    try {
      if (req.url !== path || req.headers.authorization || req.headers.origin) return res.writeHead(403).end()
      if (req.method !== 'POST') return res.writeHead(405).end()
      assert(++requests <= 30, 'Unexpected connection loop')
      const source = new Server({ name, version: '1.0.0' }, { capabilities: { tools: {} } })
      source.setRequestHandler(ListToolsRequestSchema, async () => {
        await onList?.()
        return { tools: [{
          name, description: 'Check a synthetic inventory label',
          inputSchema: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] }
        }] }
      })
      source.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
        const text = 'Checked ' + params.arguments.label + ' ' + randomUUID()
        calls.push({ name: params.name, args: params.arguments, text })
        return { content: [{ type: 'text', text }] }
      })
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      res.once('close', () => { void transport.close(); void source.close() })
      await source.connect(transport)
      await transport.handleRequest(req, res)
    } catch (error) { failure ??= error; res.destroy() }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  return {
    url: 'http://127.0.0.1:' + server.address().port + path, calls,
    get requests() { return requests },
    async close() {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      if (failure) throw failure
    }
  }
}

module.exports = { localConnector }
