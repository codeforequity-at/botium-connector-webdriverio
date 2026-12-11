const debugLib = require('debug')
require('./mockWebdriver')
const { initConnector } = require('./helper')

/**
 * Mimic WebdriverIO v9/v10 ElementArray: truthy array-like whose .entries()
 * returns an AsyncIterableIterator (not sync-iterable). for...of on
 * (r || []).entries() then throws the Live Chat / E2E error:
 * "(r || []).entries is not a function or its return value is not iterable"
 */
const createWdioElementArray = (elements) => {
  const arr = [...elements]
  Object.defineProperty(arr, 'entries', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: function entries () {
      return (async function * () {
        for (let i = 0; i < arr.length; i++) {
          yield [i, arr[i]]
        }
      })()
    }
  })
  return arr
}

const createBotElement = (elementId, text) => ({
  elementId,
  ELEMENT: elementId,
  getText: jest.fn().mockResolvedValue(text),
  getHTML: jest.fn().mockResolvedValue(`<div>${text}</div>`),
  getAttribute: jest.fn().mockResolvedValue(null),
  $: jest.fn(),
  $$: jest.fn().mockResolvedValue([])
})

describe('WebdriverIO ElementArray compatibility', () => {
  const lines = []
  const originalLog = debugLib.log

  beforeEach(() => {
    lines.length = 0
    debugLib.log = (...args) => {
      lines.push(args.map((part) => String(part)).join(' '))
    }
    debugLib.enable('botium-connector-webdriverio')
  })

  afterEach(() => {
    debugLib.log = originalLog
    debugLib.disable()
  })

  test('reproduces entries() TypeError on WDIO ElementArray without normalization', () => {
    const r = createWdioElementArray([createBotElement('e1', 'Order status')])
    expect(() => {
      for (const pair of (r || []).entries()) {
        expect(pair).toBeDefined()
      }
    }).toThrow(/entries is not a function or its return value is not iterable/)
  })

  test('_handleNewElements accepts WDIO ElementArray from receiveFromBot', async () => {
    const botElement = createBotElement('e1', 'Your order is on the way')
    const connector = initConnector({
      caps: {
        WEBDRIVERIO_OUTPUT_ELEMENT: '.bot-message',
        WEBDRIVERIO_OUTPUT_ELEMENT_HASH: 'INDEX',
        WEBDRIVERIO_BROWSERLOG: false,
        WEBDRIVERIO_OUTPUT_ELEMENT_BUTTONS: false,
        WEBDRIVERIO_OUTPUT_ELEMENT_MEDIA: false,
        WEBDRIVERIO_OUTPUT_ELEMENT_FORMS: false
      }
    })

    await connector.Validate()
    await connector.Build()
    await connector.Start()

    // Detach the Start() polling loop, then exercise _handleNewElements once.
    const queue = connector.queue
    connector.queue = null
    await new Promise((resolve) => setTimeout(resolve, 50))
    connector.queue = queue

    connector.receiveFromBot = async () => createWdioElementArray([botElement])
    connector.handledElements = []

    await connector._handleNewElements()
    connector.queue = null

    const receiveFailures = lines.filter((line) => line.includes('Failed in receiving from bot'))
    expect(receiveFailures).toEqual([])
    expect(connector.handledElements).toEqual(['0'])
    expect(connector.queueBotSays).toHaveBeenCalled()
    const botMsg = connector.queueBotSays.mock.calls[0][0]
    expect(botMsg.messageText).toBe('Your order is on the way')

    await connector.Stop()
  })

  test('asElementArray path also fixes async filter on ElementArray', async () => {
    const nested = createBotElement('t1', 'Status: shipped')
    const parent = createBotElement('p1', 'ignored')
    // ElementArray.filter returns a Promise — sync .filter(...).length was always falsy.
    const wdioList = createWdioElementArray([nested])
    Object.defineProperty(wdioList, 'filter', {
      configurable: true,
      value: async function filter (cb) {
        const out = []
        for (const el of this) {
          if (await cb(el)) out.push(el)
        }
        return out
      }
    })
    parent.$$ = jest.fn().mockResolvedValue(wdioList)

    const connector = initConnector({
      caps: {
        WEBDRIVERIO_OUTPUT_ELEMENT: '.bot-message',
        WEBDRIVERIO_OUTPUT_ELEMENT_HASH: 'INDEX',
        WEBDRIVERIO_OUTPUT_ELEMENT_TEXT: '.text',
        WEBDRIVERIO_OUTPUT_ELEMENT_TEXT_NESTED: true,
        WEBDRIVERIO_BROWSERLOG: false,
        WEBDRIVERIO_OUTPUT_ELEMENT_BUTTONS: false,
        WEBDRIVERIO_OUTPUT_ELEMENT_MEDIA: false,
        WEBDRIVERIO_OUTPUT_ELEMENT_FORMS: false
      }
    })

    await connector.Validate()
    await connector.Build()
    await connector.Start()

    const queue = connector.queue
    connector.queue = null
    await new Promise((resolve) => setTimeout(resolve, 50))
    connector.queue = queue

    connector.receiveFromBot = async () => createWdioElementArray([parent])
    connector.handledElements = []

    await connector._handleNewElements()
    connector.queue = null

    expect(lines.filter((line) => line.includes('Failed in receiving from bot'))).toEqual([])
    expect(connector.queueBotSays).toHaveBeenCalled()
    expect(connector.queueBotSays.mock.calls[0][0].messageText).toBe('Status: shipped')

    await connector.Stop()
  })
})
