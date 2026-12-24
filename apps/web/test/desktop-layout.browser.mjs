// Run against an already-running server for this worktree:
// $env:DESKTOP_TEST_URL='http://127.0.0.1:4178'; $env:CHROME_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'; node --test test/desktop-layout.browser.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const baseUrl = process.env.DESKTOP_TEST_URL
const chromePath = process.env.CHROME_PATH
const samplePdf = fileURLToPath(
  new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
)

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await check()) return
    await sleep(100)
  }
  throw new Error(`Timed out: ${description}`)
}

test('desktop PDF, divider and payment layout', async (t) => {
  assert.ok(
    baseUrl,
    'Set DESKTOP_TEST_URL to this worktree’s running web server',
  )
  assert.ok(chromePath, 'Set CHROME_PATH to a local Chromium executable')
  const profile = await mkdtemp(
    join(process.env.OPENCODE_TEST_TMP ?? tmpdir(), 'desktop-layout-'),
  )
  const browser = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  let socket
  try {
    let portFile
    await waitFor(async () => {
      try {
        portFile = await readFile(join(profile, 'DevToolsActivePort'), 'utf8')
        return true
      } catch {
        return false
      }
    }, 'isolated Chromium startup')
    const [port, path] = portFile.split('\n')
    socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = reject
    })
    let nextId = 0
    const pending = new Map()
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      const call = pending.get(message.id)
      if (!call) return
      pending.delete(message.id)
      if (message.error) call.reject(new Error(JSON.stringify(message.error)))
      else call.resolve(message.result)
    }
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++nextId
        pending.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, method, params, sessionId }))
      })
    const { targetId } = await send('Target.createTarget', {
      url: 'about:blank',
    })
    const { sessionId } = await send('Target.attachToTarget', {
      targetId,
      flatten: true,
    })
    const command = (method, params = {}) => send(method, params, sessionId)
    const evaluate = async (expression) => {
      const response = await command('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
      if (response.exceptionDetails)
        throw new Error(JSON.stringify(response.exceptionDetails))
      return response.result.value
    }
    const viewport = (width, height) =>
      command('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      })
    const key = async (name, code) => {
      await command('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: name,
        code: name,
        windowsVirtualKeyCode: code,
      })
      await command('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: name,
        code: name,
        windowsVirtualKeyCode: code,
      })
    }
    const mouse = (type, x, y, button = 'none') =>
      command('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button,
        buttons: button === 'left' && type !== 'mouseReleased' ? 1 : 0,
        clickCount: 1,
      })
    const scrollState = () =>
      evaluate(`(() => {
      const page = document.querySelector('[aria-label="Seite 2"]');
      const area = page.parentElement;
      const bounds = area.getBoundingClientRect();
      const visible = [...area.querySelectorAll('section')].map((element) => {
        const rect = element.getBoundingClientRect();
        return Math.max(0, Math.min(rect.bottom, bounds.top + area.clientHeight) - Math.max(rect.top, bounds.top));
      });
      return { top: area.scrollTop, height: area.clientHeight, content: area.scrollHeight,
        counter: document.querySelector('#pdf-page-next').previousElementSibling.textContent,
        previousDisabled: document.querySelector('#pdf-page-previous').disabled,
        nextDisabled: document.querySelector('#pdf-page-next').disabled, visible };
    })()`)
    const separatorState = () =>
      evaluate(`(() => {
      const separator = document.querySelector('[data-slot="resizable-handle"]');
      const rect = separator.getBoundingClientRect();
      return { min: Number(separator.getAttribute('aria-valuemin')),
        max: Number(separator.getAttribute('aria-valuemax')),
        now: Number(separator.getAttribute('aria-valuenow')),
        x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`)
    await viewport(1280, 840)
    await command('Page.enable')
    await command('Page.navigate', { url: baseUrl })
    await waitFor(
      () => evaluate('!!document.querySelector("input[type=file]")'),
      'file input',
    )
    await command('DOM.enable')
    const { root } = await command('DOM.getDocument')
    const { nodeId } = await command('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'input[type=file]',
    })
    await command('DOM.setFileInputFiles', {
      nodeId,
      files: [resolve(samplePdf)],
    })
    await waitFor(
      () =>
        evaluate(
          `!!document.querySelector('[aria-label="Seite 2"]') && !!document.querySelector('#invoice-payment-review-confirm')`,
        ),
      'sample PDF and editor',
    )

    await t.test(
      'Next and Previous keep the visible PDF page and counter in sync',
      async () => {
        const before = await scrollState()
        assert.ok(
          before.content > before.height,
          `PDF has no scroll range: ${JSON.stringify(before)}`,
        )
        await evaluate(`document.querySelector('#pdf-page-next').click()`)
        await waitFor(
          async () => (await scrollState()).counter === '2 / 2',
          'page 2 counter',
        )
        await sleep(800)
        const next = await scrollState()
        assert.equal(next.counter, '2 / 2')
        assert.equal(next.previousDisabled, false)
        assert.ok(next.top > 0)
        await evaluate(`document.querySelector('#pdf-page-previous').click()`)
        await waitFor(
          async () => (await scrollState()).counter === '1 / 2',
          'page 1 counter',
        )
        await sleep(800)
        const previous = await scrollState()
        assert.equal(previous.counter, '1 / 2')
        assert.equal(previous.previousDisabled, true)
        assert.ok(previous.top <= 16, JSON.stringify(previous))
        await evaluate(`(() => {
        const area = document.querySelector('[aria-label="Seite 2"]').parentElement;
        area.scrollTop = area.scrollHeight;
      })()`)
        await waitFor(
          async () => (await scrollState()).counter === '2 / 2',
          'manual scroll to page 2',
        )
      },
    )

    await t.test(
      'payment confirmation stays inside the editor at 1280px',
      async () => {
        await evaluate(`(() => {
        const blocker = [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Zahlung · Unbedingter Zahlbetrag laut PDF'));
        if (!blocker) throw Error('Payment review blocker missing');
        blocker.click();
        const input = document.querySelector('#invoice-payment-printedPayable');
        if (!input) throw Error('Payment input missing');
        input.focus();
      })()`)
        await command('Input.insertText', { text: '300' })
        const layout = await evaluate(`(() => {
        const aside = document.querySelector('aside[aria-label="Rechnungsdaten"]');
        const button = document.querySelector('#invoice-payment-review-confirm');
        return { input: document.querySelector('#invoice-payment-printedPayable').value,
          buttonRight: button.getBoundingClientRect().right,
          editorRight: aside.getBoundingClientRect().right,
          scrollWidth: aside.scrollWidth, clientWidth: aside.clientWidth };
      })()`)
        assert.equal(layout.input, '300')
        assert.ok(
          layout.buttonRight <= layout.editorRight,
          JSON.stringify(layout),
        )
        assert.ok(
          layout.scrollWidth <= layout.clientWidth,
          JSON.stringify(layout),
        )
      },
    )

    await t.test(
      'tax heading and button fit at the 68% divider limit',
      async () => {
        const initial = await separatorState()
        try {
          await mouse('mouseMoved', initial.x, initial.y)
          await mouse('mousePressed', initial.x, initial.y, 'left')
          await mouse('mouseMoved', initial.x + 200, initial.y, 'left')
          await mouse('mouseReleased', initial.x + 200, initial.y, 'left')
          const resized = await separatorState()
          assert.ok(Math.abs(resized.now - 68) < 0.1, JSON.stringify(resized))
          const layout = await evaluate(`(() => {
          const aside = document.querySelector('aside[aria-label="Rechnungsdaten"]');
          const button = document.querySelector('#invoice-vat-add');
          const heading = button.parentElement.querySelector('h2');
          return { scrollWidth: aside.scrollWidth, clientWidth: aside.clientWidth,
            headingRight: heading.getBoundingClientRect().right,
            buttonRight: button.getBoundingClientRect().right,
            editorRight: aside.getBoundingClientRect().right };
        })()`)
          assert.ok(
            layout.headingRight <= layout.editorRight,
            JSON.stringify(layout),
          )
          assert.ok(
            layout.buttonRight <= layout.editorRight,
            JSON.stringify(layout),
          )
          assert.ok(
            layout.scrollWidth <= layout.clientWidth,
            JSON.stringify(layout),
          )
        } finally {
          const current = await separatorState()
          await mouse('mouseMoved', current.x, current.y)
          await mouse('mousePressed', current.x, current.y, 'left')
          await mouse('mouseMoved', initial.x, initial.y, 'left')
          await mouse('mouseReleased', initial.x, initial.y, 'left')
        }
      },
    )

    await viewport(1440, 900)
    await sleep(300)
    await t.test('divider resizes with keyboard and mouse', async () => {
      const initial = await separatorState()
      assert.ok(
        initial.min < initial.now && initial.now < initial.max,
        JSON.stringify(initial),
      )
      await evaluate(
        `document.querySelector('[data-slot="resizable-handle"]').focus()`,
      )
      await key('ArrowLeft', 37)
      const keyboard = await separatorState()
      assert.ok(
        keyboard.now < initial.now,
        JSON.stringify({ initial, keyboard }),
      )
      await mouse('mouseMoved', keyboard.x, keyboard.y)
      await mouse('mousePressed', keyboard.x, keyboard.y, 'left')
      await mouse('mouseMoved', keyboard.x + 35, keyboard.y, 'left')
      await mouse('mouseReleased', keyboard.x + 35, keyboard.y, 'left')
      const dragged = await separatorState()
      assert.ok(
        dragged.now > keyboard.now,
        JSON.stringify({ keyboard, dragged }),
      )
    })

    await t.test(
      'clicking the PDF then pressing Page Down scrolls it',
      async () => {
        await evaluate(
          `document.querySelector('[aria-label="Seite 1"]').parentElement.scrollTop = 0`,
        )
        const point = await evaluate(`(() => {
        const r = document.querySelector('[aria-label="Seite 1"]').getBoundingClientRect();
        return { x: Math.min(400, r.right - 10), y: Math.max(200, r.top + 100) };
      })()`)
        await mouse('mousePressed', point.x, point.y, 'left')
        await mouse('mouseReleased', point.x, point.y, 'left')
        const before = await scrollState()
        await key('PageDown', 34)
        await waitFor(
          async () => (await scrollState()).top > before.top,
          'Page Down scroll',
        )
        await sleep(600)
        await key('ArrowDown', 40)
        await sleep(600)
        const scrolled = await scrollState()
        assert.ok(
          scrolled.visible[0] > scrolled.visible[1],
          JSON.stringify(scrolled),
        )
        assert.equal(scrolled.counter, '1 / 2', JSON.stringify(scrolled))
        assert.equal(scrolled.nextDisabled, false, JSON.stringify(scrolled))
        await evaluate(
          `document.querySelector('[aria-label="Seite 2"]').scrollIntoView({ block: 'center' })`,
        )
        await waitFor(
          async () => (await scrollState()).counter === '2 / 2',
          'page 2 mostly visible',
        )
        assert.equal((await scrollState()).nextDisabled, true)
      },
    )
  } finally {
    socket?.close()
    browser.kill()
  }
})
