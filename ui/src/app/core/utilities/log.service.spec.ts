import type { LogFilter } from '@/app/core/utilities/log-lines'
import type { LogUpdate } from '@/app/core/utilities/log.service'
import type { FakeApi, FakeIoNamespace, FakeModalService, FakeToastr, FakeWs } from '@/testing'
import type { ComponentFixture } from '@angular/core/testing'
import type { Subscription } from 'rxjs'

import { TestBed } from '@angular/core/testing'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { CONFIRM_MODAL_DATA, PLUGIN_LOGS_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { PluginLogsComponent } from '@/app/core/plugins/plugin-logs/plugin-logs.component'
import { SAVE_AS } from '@/app/core/utilities/file-saver.factory'
import { LogService } from '@/app/core/utilities/log.service'
import { LogsComponent } from '@/app/modules/logs/logs.component'
import { HomebridgeLogsWidgetComponent } from '@/app/modules/status/widgets/homebridge-logs-widget/homebridge-logs-widget.component'
import { activeModalStub, fakeApi, fakeSaveAs, fakeWs, makeAuth, makePlugin, makeSettings, makeWidget, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * LogService: the one place the log is streamed, filtered, downloaded and truncated. The logs page, the dashboard
 * widget and the plugin log window each hold one of their own, and each draws what its `updates` stream sends, so these
 * specs read that stream.
 *
 * It must emit `tail-log` exactly once per connection, or every line arrives twice.
 */
describe('logService', () => {
  let ws: FakeWs
  let io: FakeIoNamespace
  let api: FakeApi
  let toastr: FakeToastr
  let modal: FakeModalService
  let saveAs: ReturnType<typeof fakeSaveAs>
  let service: LogService
  let watching: Subscription | undefined
  let updates: LogUpdate[]

  /** What a view drawing the stream shows: its rows, the partial line after them, and any notice. */
  interface Screen {
    lines: string[]
    notice: string | null
    tail: string | null
  }

  let screen: Screen

  async function start(options: { filter?: LogFilter } = {}) {
    TestBed.resetTestingModule()
    saveAs = fakeSaveAs()
    ws = fakeWs()
    api = fakeApi()
    toastr = toastrStub()
    modal = modalServiceSpy()

    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
        provideFakes({ api, ws, toastr, modal }),
        { provide: SAVE_AS, useValue: saveAs },
        LogService,
      ],
    })

    service = TestBed.inject(LogService)
    watch()
    service.startLog(options.filter)
    io = ws.owned.at(-1)!
    return service
  }

  /** Follow the stream as a view does, replaying each update onto a screen. */
  function watch() {
    watching?.unsubscribe()
    updates = []
    screen = { lines: [], notice: null, tail: null }
    watching = service.updates.subscribe((update) => {
      updates.push(update)
      switch (update.kind) {
        case 'redraw':
          screen = {
            lines: update.lines.map(line => line.text),
            notice: null,
            tail: update.tail,
          }
          return
        case 'append':
          screen.lines.push(...update.lines.map(line => line.text))
          screen.tail = update.tail
          return
        case 'notice':
          screen.notice = update.text
      }
    })
  }

  /** The updates since the given count, so a test reads only what its own action sent. */
  function since(count: number): LogUpdate[] {
    return updates.slice(count)
  }

  /** Whether each append among the updates is live. */
  function liveness(list: LogUpdate[]): boolean[] {
    return list.flatMap(update => update.kind === 'append'
      ? [update.live]
      : [])
  }

  /** A filter on the given sources' own lines, as the picker on the logs page sets one. */
  function sourcesFilter(...sources: string[]): LogFilter {
    return {
      search: null,
      sources: new Set(sources),
      withHomebridgeAfter: false,
    }
  }

  /** The filter the plugin log window starts with: its sources, and the lines Homebridge writes straight after them. */
  function windowFilter(...sources: string[]): LogFilter {
    return {
      ...sourcesFilter(...sources),
      withHomebridgeAfter: true,
    }
  }

  const STAMP = '12/1/2026, 10:05:09 PM'

  /**
   * A line as Homebridge's logger writes it: a white timestamp, then the name
   * in cyan, or no name for Homebridge itself. ⚠️ Real ESC bytes, written as
   * \u001B, as the source is read from the colors.
   */
  function logged(name: string | null, message: string): string {
    const prefix = name === null
      ? ''
      : `\u001B[36m[${name}]\u001B[39m `
    return `\u001B[37m[${STAMP}] \u001B[39m${prefix}${message}`
  }

  /** Bring the socket up, which is what makes the service ask for the log. */
  function connect() {
    io.markConnected()
  }

  function stdout(data: string) {
    io.socket.fire('stdout', data)
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(console.error).mockClear()
  })

  afterEach(() => {
    watching?.unsubscribe()
    watching = undefined
    vi.useRealTimers()
  })

  it('connects to the log namespace on a socket of its own', async () => {
    await start()

    expect(ws.connectToOwnedNamespace).toHaveBeenCalledWith('log')
    expect(ws.connectToNamespace).not.toHaveBeenCalled()
  })

  it('asks for the log exactly once per connection', async () => {
    // Emitting `tail-log` synchronously as well as on `connected` attaches
    // two log streams to the socket, and every line arrives twice (#2806)
    await start()
    connect()

    // Only the pty log methods read the size, and production never runs them.
    expect(io.socket.payloadsFor('tail-log')).toEqual([
      { cols: 80, rows: 24 },
    ])
  })

  it('starts the view over, empty, on every connection', async () => {
    await start()
    connect()
    stdout('first run\n\r')
    const before = updates.length

    io.connected.next()

    expect(since(before)).toEqual([
      { kind: 'redraw', lines: [], tail: '' },
    ])
    expect(io.socket.payloadsFor('tail-log')).toHaveLength(2)
  })

  it('says so when the socket drops, until the next connection draws the view again', async () => {
    await start()
    connect()

    io.socket.fire('disconnect')
    expect(screen.notice).toBe('logs.disconnected')

    io.connected.next()
    expect(screen.notice).toBeNull()
  })

  describe('the updates a view receives', () => {
    it('begins with a redraw of what is kept, for a view that subscribes once the stream is running', async () => {
      await start()
      connect()
      stdout('a line\n\rhalf of a li')

      watch()

      expect(updates).toEqual([
        {
          kind: 'redraw',
          lines: [
            expect.objectContaining({ text: 'a line' }),
          ],
          tail: 'half of a li',
        },
      ])
    })

    it('carries the whole lines a chunk completes and the partial line after them', async () => {
      await start()
      connect()
      const before = updates.length

      stdout('a line\n\ranother li')

      expect(since(before)).toEqual([
        {
          kind: 'append',
          lines: [
            expect.objectContaining({ text: 'a line' }),
          ],
          live: false,
          tail: 'another li',
        },
      ])
    })

    it('marks the appends live once the server has sent the tail of the log', async () => {
      await start()
      connect()
      stdout('from the tail\n\r')

      io.socket.fire('live')
      stdout('new to the log\n\r')

      expect(liveness(updates)).toEqual([false, true])
    })

    it('marks the filtered appends live once the server has sent the tail of the log', async () => {
      // The plugin log window always runs filtered, so this is the only way its screen reader hears new lines.
      await start({
        filter: sourcesFilter('Kitchen'),
      })
      connect()
      stdout(`${logged('Kitchen', 'from the tail')}\n\r`)

      io.socket.fire('live')
      stdout(`${logged('Kitchen', 'new to the log')}\n\r`)

      expect(liveness(updates)).toEqual([false, true])
    })

    it('starts each connection not live, as the server sends the tail again', async () => {
      // A restart of the UI reconnects an open log, and the tail it sends then must not be read aloud as new lines.
      await start()
      connect()
      io.socket.fire('live')
      io.socket.fire('disconnect')

      io.connected.next()
      const before = updates.length
      stdout('from the tail again\n\r')
      io.socket.fire('live')
      stdout('new to the log\n\r')

      expect(liveness(since(before))).toEqual([false, true])
    })

    it('sends nothing for a chunk with no line the filter passes', async () => {
      await start({
        filter: sourcesFilter('Hue'),
      })
      connect()
      const before = updates.length

      stdout(`${logged('Nest', 'theirs')}\n\r`)

      expect(since(before)).toEqual([])
    })
  })

  describe('what reaches the view', () => {
    it('shows the whole stream when nothing is filtered', async () => {
      await start()
      connect()

      stdout('a line\n\ranother line\n\r')

      expect(screen.lines).toEqual(['a line', 'another line'])
    })

    it('shows only the matching lines while a filter is set', async () => {
      await start()
      connect()
      service.setSearchFilter('homekit')

      stdout('setting up homekit\n\rsomething else\n\rhomekit ready\n\r')

      expect(screen.lines).toEqual(['setting up homekit', 'homekit ready'])
    })

    it('matches regardless of case', async () => {
      await start()
      connect()
      service.setSearchFilter('HomeKit')

      stdout('setting up homekit\n\r')

      expect(screen.lines).toEqual(['setting up homekit'])
    })

    it('looks past the color codes when matching', async () => {
      // A color reset landing inside the phrase would otherwise stop the
      // filter matching it.
      // ⚠️ Real ESC bytes, written as \u001B: a bare '[0m' is ordinary
      // text, and a test using that passes whether or not the code strips
      // anything.
      await start()
      connect()
      service.setSearchFilter('homekit ready')

      stdout('homekit\u001B[0m ready\n\rsomething else\n\r')

      expect(screen.lines).toEqual(['homekit\u001B[0m ready'])
    })

    it('keeps only the sources it was started with', async () => {
      await start({
        filter: sourcesFilter('Hue', 'homebridge-hue'),
      })
      connect()

      stdout(`${logged('Hue', 'mine')}\n\r${logged('homebridge-hue', 'my child bridge')}\n\r${logged('Nest', 'theirs')}\n\r`)

      expect(screen.lines).toEqual([
        logged('Hue', 'mine'),
        logged('homebridge-hue', 'my child bridge'),
      ])
    })

    it('keeps the untagged continuation lines of a preset source', async () => {
      // A stack trace has the plugin tag only on its first line
      await start({
        filter: sourcesFilter('Hue'),
      })
      connect()

      stdout(`${logged('Hue', 'Error')}\n\r    at doThing()\n\r    at doOther()\n\r`)

      expect(screen.lines).toEqual([
        logged('Hue', 'Error'),
        '    at doThing()',
        '    at doOther()',
      ])
    })

    it('stops following the continuation at the next tagged line', async () => {
      await start({
        filter: sourcesFilter('Hue'),
      })
      connect()

      stdout(`${logged('Hue', 'Error')}\n\r    at doThing()\n\r${logged('Nest', 'theirs')}\n\r    at theirThing()\n\r`)

      expect(screen.lines).toEqual([
        logged('Hue', 'Error'),
        '    at doThing()',
      ])
    })

    it('stops following the continuation at a timestamped line from Homebridge itself', async () => {
      await start({
        filter: sourcesFilter('Hue'),
      })
      connect()

      stdout(`${logged('Hue', 'Error')}\n\r${logged(null, 'Homebridge is running.')}\n\r    still Homebridge\n\r`)

      expect(screen.lines).toEqual([
        logged('Hue', 'Error'),
      ])
    })

    it('shows the lines Homebridge writes itself straight after a preset source, as the plugin log window does', async () => {
      // Homebridge reports a child bridge that cannot load its plugin without naming the plugin
      await start({
        filter: windowFilter('homebridge-hue'),
      })
      connect()

      stdout(`${logged('homebridge-hue', 'Launched child bridge with PID 4242.')}\n\r${logged(null, 'Child bridge failed to load plugin:')}\n\r`)
      stdout(`    at loadPlugin (index.js:1:1)\n\r${logged('Nest', 'theirs')}\n\r${logged(null, 'Homebridge is running.')}\n\r`)

      const shown = [
        logged('homebridge-hue', 'Launched child bridge with PID 4242.'),
        logged(null, 'Child bridge failed to load plugin:'),
        '    at loadPlugin (index.js:1:1)',
      ]
      expect(screen.lines).toEqual(shown)

      // A redraw reads the kept lines through the same filter
      service.clearSearchFilter()
      expect(screen.lines).toEqual(shown)
    })

    it('leaves out the server\'s banner and the partial first line while sources are selected', async () => {
      await start({
        filter: sourcesFilter('Hue'),
      })
      connect()

      stdout('\u001B[0;36mLoading logs using native method...\r\n\u001B[0m')
      stdout(`ccessories.\n\r${logged('Hue', 'mine')}\n\r`)

      expect(screen.lines).toEqual([
        logged('Hue', 'mine'),
      ])
    })
  })

  describe('a partial line', () => {
    it('reaches the view as it arrives while nothing is filtered', async () => {
      await start()
      connect()

      stdout('half of a li')
      expect(screen).toMatchObject({ lines: [], tail: 'half of a li' })

      stdout('ne\n\r')
      expect(screen).toMatchObject({
        lines: ['half of a line'],
        tail: '',
      })
    })

    it('is shown once, whole, when its end arrives while filtered', async () => {
      await start({
        filter: sourcesFilter('Hue'),
      })
      connect()

      stdout(logged('Hue', 'half of a li'))
      expect(screen).toMatchObject({ lines: [], tail: null })

      stdout('ne\n\r')
      expect(screen).toMatchObject({
        lines: [
          logged('Hue', 'half of a line'),
        ],
        tail: null,
      })
    })

    it('comes back after the whole lines when the filter is cleared', async () => {
      await start()
      connect()
      stdout('one\n\rtwo, not finish')
      service.setSearchFilter('one')
      expect(screen).toMatchObject({
        lines: ['one'],
        tail: null,
      })

      service.clearSearchFilter()

      expect(screen).toMatchObject({
        lines: ['one'],
        tail: 'two, not finish',
      })
    })
  })

  describe('the sources seen', () => {
    it('lists each source with a kept line once, sorted', async () => {
      await start()
      connect()

      stdout(`${logged('Kitchen', 'one')}\n\r${logged('Hallway', 'two')}\n\r${logged('Kitchen', 'three')}\n\r${logged(null, 'four')}\n\r`)

      expect(service.sources()).toEqual(['Hallway', 'Homebridge', 'Kitchen'])
    })

    it('lists nothing for lines that have no source', async () => {
      await start()
      connect()

      stdout('\u001B[0;36mLoading logs using native method...\r\n\u001B[0m')

      expect(service.sources()).toEqual([])
    })

    it('drops a source once its last kept line is dropped', async () => {
      await start()
      connect()
      stdout(`${logged('Kitchen', 'the only one')}\n\r`)

      for (let index = 0; index < 10000; index += 1) {
        stdout(`${logged('Hallway', `line ${index}`)}\n\r`)
      }

      expect(service.sources()).toEqual(['Hallway'])
    })

    it('keeps listing a selected source after its lines are gone, so it can be cleared', async () => {
      await start()
      connect()
      stdout(`${logged('Kitchen', 'the only one')}\n\r`)
      service.toggleSourceFilter('Kitchen')

      for (let index = 0; index < 10000; index += 1) {
        stdout(`${logged('Hallway', `line ${index}`)}\n\r`)
      }

      expect(service.sources()).toEqual(['Hallway', 'Kitchen'])
    })
  })

  describe('the source filter', () => {
    it('redraws the kept lines of the selected sources', async () => {
      await start()
      connect()
      stdout(`${logged('Kitchen', 'one')}\n\r${logged('Hallway', 'two')}\n\r`)
      const before = updates.length

      service.toggleSourceFilter('Kitchen')

      expect(since(before)).toEqual([
        {
          kind: 'redraw',
          lines: [
            expect.objectContaining({
              text: logged('Kitchen', 'one'),
            }),
          ],
          tail: null,
        },
      ])
      expect(service.selectedSources()).toEqual(new Set(['Kitchen']))
    })

    it('clears a source that is already selected', async () => {
      await start()
      connect()
      service.toggleSourceFilter('Kitchen')

      service.toggleSourceFilter('Kitchen')

      expect(service.selectedSources()).toEqual(new Set())
    })

    it('needs the search to match as well', async () => {
      await start()
      connect()
      stdout(`${logged('Kitchen', 'on')}\n\r${logged('Kitchen', 'off')}\n\r${logged('Hallway', 'off')}\n\r`)
      service.toggleSourceFilter('Kitchen')

      service.setSearchFilter('off')

      expect(screen.lines).toEqual([
        logged('Kitchen', 'off'),
      ])
    })

    it('puts every line back when the selection is cleared', async () => {
      await start()
      connect()
      stdout(`banner\r\n${logged('Kitchen', 'one')}\n\r${logged('Hallway', 'two')}\n\r`)
      service.toggleSourceFilter('Kitchen')

      service.clearSourceFilter()

      expect(service.selectedSources()).toEqual(new Set())
      expect(screen.lines).toEqual([
        'banner',
        logged('Kitchen', 'one'),
        logged('Hallway', 'two'),
      ])
    })
  })

  describe('reconnecting', () => {
    it('forgets the lines and sources of the last connection, and keeps the filter', async () => {
      await start()
      connect()
      stdout(`${logged('Kitchen', 'one')}\n\r${logged('Hallway', 'two')}\n\r`)
      service.toggleSourceFilter('Kitchen')

      io.connected.next()

      // The server sends the tail again, so only the selection is still listed
      expect(service.selectedSources()).toEqual(new Set(['Kitchen']))
      expect(service.sources()).toEqual(['Kitchen'])

      // And nothing from before comes back with the next redraw
      service.clearSourceFilter()
      expect(screen.lines).toEqual([])
    })

    it('drops a partial line from the last connection', async () => {
      await start()
      connect()
      stdout('half of a li')

      io.connected.next()
      stdout('fresh line\n\r')
      service.setSearchFilter('line')

      expect(screen.lines).toEqual(['fresh line'])
    })
  })

  describe('the search filter', () => {
    it('redraws the kept log rather than waiting for new lines', async () => {
      await start()
      connect()
      stdout('setting up homekit\n\rsomething else\n\r')
      const before = updates.length

      service.setSearchFilter('homekit')

      expect(since(before).map(update => update.kind)).toEqual(['redraw'])
      expect(screen.lines).toEqual(['setting up homekit'])
    })

    it('puts everything back when cleared', async () => {
      await start()
      connect()
      stdout('setting up homekit\n\rsomething else\n\r')
      service.setSearchFilter('homekit')

      service.clearSearchFilter()

      expect(service.getSearchFilter()).toBeNull()
      expect(screen.lines).toEqual(['setting up homekit', 'something else'])
    })

    it('lowercases what it was given', async () => {
      await start()
      service.setSearchFilter('HomeKit')

      expect(service.getSearchFilter()).toBe('homekit')
    })

    it('does not keep an unbounded buffer', async () => {
      // The cap drops the oldest line, and a redraw through a filter reads every line kept.
      const { MAX_LINES } = await import('@/app/core/utilities/log.service')
      await start()
      connect()
      for (let index = 0; index < MAX_LINES + 100; index += 1) {
        stdout(`line ${index}\n\r`)
      }

      service.setSearchFilter('line')

      expect(screen.lines).toHaveLength(MAX_LINES)
      expect(screen.lines.at(-1)).toBe(`line ${MAX_LINES + 99}`)
    })
  })

  describe('downloading the log', () => {
    async function settle() {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve()
      }
    }

    function blobResponse(text: string) {
      return {
        body: new Blob([text], { type: 'text/plain' }),
      }
    }

    it('warns that the log may contain sensitive information first', async () => {
      await start()
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse('hello'))

      void service.downloadLogFile()
      await settle()

      expect(modal.lastOpened()!.content).toBe(ConfirmComponent)
      expect(modal.dataFor(CONFIRM_MODAL_DATA)).toMatchObject({
        title: 'logs.title_download_log_file',
        message: 'logs.download_warning',
      })
    })

    it('downloads nothing when the warning is dismissed', async () => {
      await start()

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.dismiss()
      await settle()

      expect(api.callsTo('get', '/platform-tools/hb-service/log/download')).toEqual([])
    })

    it('asks for the whole file as a blob', async () => {
      await start()
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse('hello'))

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      expect(api.lastCall('get', '/platform-tools/hb-service/log/download')?.options)
        .toEqual({ observe: 'response', responseType: 'blob' })
      expect(saveAs).toHaveBeenCalledWith(expect.any(Blob), 'homebridge.log.txt')
    })

    it('saves only the matching lines while a filter is set', async () => {
      await start()
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse('setting up homekit\nsomething else\nhomekit ready\n'))
      service.setSearchFilter('homekit')

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      const saved = saveAs.mock.calls.at(-1)![0] as Blob
      expect(await saved.text()).toBe('setting up homekit\nhomekit ready')
    })

    it('saves the whole file through the source filter, without colors, under the name given', async () => {
      // The picker's filter saves only the selected sources' own lines and their continuations
      await start({
        filter: sourcesFilter('Kitchen'),
      })
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse([
        logged('Kitchen', 'one'),
        '    at doThing()',
        logged(null, 'Homebridge is running.'),
        logged('Hallway', 'not ours'),
        logged('Kitchen', 'two'),
        '',
      ].join('\n')))

      void service.downloadLogFile('homebridge-kitchen.log.txt')
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      // The sources are only told apart by their colors, so the colored file is asked for
      expect(api.lastCall('get', '/platform-tools/hb-service/log/download')?.options)
        .toEqual({
          observe: 'response',
          params: { color: 'yes' },
          responseType: 'blob',
        })
      const [saved, name] = saveAs.mock.calls.at(-1)! as [Blob, string]
      expect(await saved.text()).toBe(`[${STAMP}] [Kitchen] one\n    at doThing()\n[${STAMP}] [Kitchen] two`)
      expect(name).toBe('homebridge-kitchen.log.txt')
    })

    it('saves the text each row shows, as the view draws a line with carriage returns in it', async () => {
      await start({
        filter: sourcesFilter('Camera'),
      })
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse(`${logged('Camera', 'frame=1\rframe=2\r')}\n`))

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      const saved = saveAs.mock.calls.at(-1)![0] as Blob
      expect(await saved.text()).toBe('frame=2')
    })

    it('saves the lines Homebridge writes itself straight after the plugin log window\'s sources', async () => {
      await start({
        filter: windowFilter('homebridge-hue'),
      })
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse([
        logged('homebridge-hue', 'Launched child bridge with PID 4242.'),
        logged(null, 'Child bridge failed to load plugin:'),
        '    at loadPlugin (index.js:1:1)',
        logged('Nest', 'theirs'),
        logged(null, 'Homebridge is running.'),
        '',
      ].join('\n')))

      void service.downloadLogFile('homebridge-hue.log.txt')
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      const saved = saveAs.mock.calls.at(-1)![0] as Blob
      expect(await saved.text()).toBe([
        `[${STAMP}] [homebridge-hue] Launched child bridge with PID 4242.`,
        `[${STAMP}] Child bridge failed to load plugin:`,
        '    at loadPlugin (index.js:1:1)',
      ].join('\n'))
    })

    it('keeps the last line of a file that does not end with a line ending', async () => {
      await start({
        filter: sourcesFilter('Kitchen'),
      })
      api.respond('get', '/platform-tools/hb-service/log/download', blobResponse(`${logged('Kitchen', 'one')}\n${logged('Kitchen', 'two')}`))

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      const saved = saveAs.mock.calls.at(-1)![0] as Blob
      expect(await saved.text()).toBe(`[${STAMP}] [Kitchen] one\n[${STAMP}] [Kitchen] two`)
    })

    it('surfaces the message the server put in the error blob', async () => {
      await start()
      api.fail('get', '/platform-tools/hb-service/log/download', {
        error: new Blob([
          JSON.stringify({ message: 'Log file not found' }),
        ]),
      })

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      expect(toastr.error).toHaveBeenCalledWith('Log file not found', 'toast.title_error')
    })

    it('falls back to its own message when the error carries none', async () => {
      await start()
      api.fail('get', '/platform-tools/hb-service/log/download', new Error('network down'))

      void service.downloadLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      expect(toastr.error).toHaveBeenCalledWith('logs.download.error', 'toast.title_error')
    })
  })

  describe('truncating the log', () => {
    async function settle() {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve()
      }
    }

    it('asks for confirmation with a destructive button', async () => {
      await start()

      void service.truncateLogFile()
      await settle()

      expect(modal.dataFor(CONFIRM_MODAL_DATA)).toMatchObject({
        title: 'logs.title_truncate_log_file',
        confirmButtonClass: 'btn-danger',
      })
    })

    it('truncates nothing when dismissed', async () => {
      await start()

      void service.truncateLogFile()
      await settle()
      modal.lastOpened()!.ref.dismiss()
      await settle()

      expect(api.callsTo('put')).toEqual([])
    })

    it('empties the view as well as the file', async () => {
      await start()
      connect()
      stdout('a line\n\r')
      api.respond('put', '/platform-tools/hb-service/log/truncate', {})
      const before = updates.length

      void service.truncateLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      expect(api.lastCall('put')?.url).toBe('/platform-tools/hb-service/log/truncate')
      expect(toastr.success).toHaveBeenCalledWith('logs.log_file_truncated', 'toast.title_success')
      expect(since(before)).toEqual([
        { kind: 'redraw', lines: [], tail: '' },
      ])
    })

    it('forgets the truncated lines and their sources, so no redraw brings them back', async () => {
      await start()
      connect()
      stdout(`${logged('Kitchen', 'one')}\n\r`)
      api.respond('put', '/platform-tools/hb-service/log/truncate', {})

      void service.truncateLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()
      service.setSearchFilter('one')

      expect(screen.lines).toEqual([])
      expect(service.sources()).toEqual([])
    })

    it('surfaces the server message on failure', async () => {
      await start()
      api.fail('put', '/platform-tools/hb-service/log/truncate', {
        error: { message: 'Permission denied' },
      })

      void service.truncateLogFile()
      await settle()
      modal.lastOpened()!.ref.close()
      await settle()

      expect(toastr.error).toHaveBeenCalledWith('Permission denied', 'toast.title_error')
    })
  })

  describe('closing with its view', () => {
    it('takes every listener off its socket, then disconnects it', async () => {
      // The socket is this log's alone, and disconnecting it is what tells the server to stop streaming.
      await start()
      connect()

      service.ngOnDestroy()

      expect(io.socket.handlers('stdout')).toEqual([])
      expect(io.socket.handlers('disconnect')).toEqual([])
      expect(io.socket.handlers('live')).toEqual([])
      expect(io.end).toHaveBeenCalledOnce()
      expect(io.socket.disconnect).toHaveBeenCalledOnce()
      expect(vi.mocked(io.socket.removeAllListeners).mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(io.socket.disconnect).mock.invocationCallOrder[0])
    })

    it('stops asking for the log on a reconnect', async () => {
      await start()
      connect()

      service.ngOnDestroy()
      io.connected.next()

      expect(io.socket.payloadsFor('tail-log')).toHaveLength(1)
    })

    it('opens no connection when started once its view is gone', async () => {
      // A host can start its log after a request or a timer, and a connection opened then would never close.
      await start()
      service.ngOnDestroy()

      service.startLog()

      expect(ws.connectToOwnedNamespace).toHaveBeenCalledOnce()
    })

    it('closes without a fuss when it never started', async () => {
      TestBed.resetTestingModule()
      ws = fakeWs()
      TestBed.configureTestingModule({
        providers: [
          provideTestTranslate(),
          provideFakes({
            api: fakeApi(),
            ws,
            toastr: toastrStub(),
            modal: modalServiceSpy(),
          }),
          LogService,
        ],
      })

      expect(() => TestBed.inject(LogService).ngOnDestroy()).not.toThrow()
      expect(ws.connectToOwnedNamespace).not.toHaveBeenCalled()
    })
  })
})

/**
 * Each host of the log view provides a log of its own, over a socket of its own. These build the real hosts with the
 * real log service and nothing standing in for it, so a host that loses its provider fails here, as it would in the
 * app, where nothing else provides one.
 */
describe('each view\'s own log', () => {
  let ws: FakeWs
  let api: FakeApi

  /** A host, and the log it provides itself. */
  interface Host {
    destroy: () => void
    log: LogService
    /** The text of each line the host's view shows, as its log's updates draw it. */
    shown: () => string[]
  }

  function host<T>(fixture: ComponentFixture<T>): Host {
    const log = fixture.componentRef.injector.get(LogService)
    let shown: string[] = []
    log.updates.subscribe((update) => {
      switch (update.kind) {
        case 'redraw':
          shown = update.lines.map(line => line.text)
          return
        case 'append':
          shown.push(...update.lines.map(line => line.text))
      }
    })
    return {
      destroy: () => fixture.destroy(),
      log,
      shown: () => shown,
    }
  }

  function openPage(): Host {
    const fixture = TestBed.createComponent(LogsComponent)
    fixture.detectChanges()
    return host(fixture)
  }

  /** Opens the dashboard widget, which starts its log on a timer once the dashboard has laid it out. */
  function openWidget(): ComponentFixture<HomebridgeLogsWidgetComponent> {
    const fixture = TestBed.createComponent(HomebridgeLogsWidgetComponent)
    fixture.componentRef.setInput('widget', makeWidget({ component: 'HomebridgeLogsWidgetComponent' }))
    fixture.componentInstance.resizeEvent = new Subject()
    fixture.componentInstance.configureEvent = new Subject()
    fixture.detectChanges()
    return fixture
  }

  /** Opens the plugin log window, which starts its log once it has the plugin's config. */
  function openPluginWindow(): ComponentFixture<PluginLogsComponent> {
    const fixture = TestBed.createComponent(PluginLogsComponent)
    fixture.detectChanges()
    return fixture
  }

  beforeEach(() => {
    vi.useFakeTimers()
    TestBed.resetTestingModule()
    ws = fakeWs()
    api = fakeApi()
    api.respond('get', '/config-editor/plugin/homebridge-test', [
      { platform: 'TestPlatform', name: 'Kitchen' },
    ])

    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
        provideFakes({
          activeModal: activeModalStub(),
          api,
          auth: makeAuth(),
          modal: modalServiceSpy(),
          settings: makeSettings(),
          toastr: toastrStub(),
          ws,
        }),
        {
          provide: PLUGIN_LOGS_MODAL_DATA,
          useValue: {
            plugin: makePlugin({ name: 'homebridge-test' }),
          },
        },
      ],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('gives each view a log and a socket of its own, and closing one leaves the others streaming', async () => {
    const page = openPage()
    const pluginWindow = host(openPluginWindow())
    await vi.advanceTimersByTimeAsync(0)
    const widget = host(openWidget())
    await vi.advanceTimersByTimeAsync(0)

    expect(ws.connectToOwnedNamespace.mock.calls).toEqual([
      ['log'],
      ['log'],
      ['log'],
    ])
    expect(ws.connectToNamespace).not.toHaveBeenCalled()
    expect(new Set([page.log, pluginWindow.log, widget.log]).size).toBe(3)
    const [pageSocket, windowSocket, widgetSocket] = ws.owned.map(io => io.socket)
    for (const io of ws.owned) {
      io.markConnected()
    }

    // Each reads its own socket, through its own filter.
    widgetSocket.fire('stdout', 'on the widget\n\r')
    pageSocket.fire('stdout', 'on the page\n\rmore of the page\n\r')
    page.log.setSearchFilter('more')
    expect(widget.shown()).toEqual(['on the widget'])
    expect(page.shown()).toEqual(['more of the page'])
    expect(widget.log.getSearchFilter()).toBeNull()
    expect(pluginWindow.log.selectedSources()).toEqual(new Set(['Kitchen', 'homebridge-test']))
    expect(page.log.selectedSources()).toEqual(new Set())

    widget.destroy()

    expect(widgetSocket.disconnect).toHaveBeenCalledOnce()
    expect(pageSocket.disconnect).not.toHaveBeenCalled()
    expect(windowSocket.disconnect).not.toHaveBeenCalled()
    pageSocket.fire('stdout', 'more still on the page\n\r')
    expect(page.shown()).toEqual(['more of the page', 'more still on the page'])

    page.destroy()
    pluginWindow.destroy()
    expect(ws.owned.every(io => io.socket.disconnect.mock.calls.length === 1)).toBe(true)
  })

  it('opens no connection for a plugin window closed before the plugin\'s config arrives', async () => {
    let answer!: (blocks: unknown[]) => void
    api.respond('get', '/config-editor/plugin/homebridge-test', () => new Promise((resolve) => {
      answer = resolve
    }))
    const pluginWindow = openPluginWindow()

    pluginWindow.destroy()
    answer([
      { platform: 'TestPlatform' },
    ])
    await vi.advanceTimersByTimeAsync(0)

    expect(ws.connectToOwnedNamespace).not.toHaveBeenCalled()
  })

  it('opens no connection for a widget removed before it starts its log', async () => {
    const widget = openWidget()

    widget.destroy()
    await vi.advanceTimersByTimeAsync(200)

    expect(ws.connectToOwnedNamespace).not.toHaveBeenCalled()
  })
})
