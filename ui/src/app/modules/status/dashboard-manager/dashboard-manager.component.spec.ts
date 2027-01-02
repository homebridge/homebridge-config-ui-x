import type { FakeApi, FakeIoNamespace, FakeModalService, FakeWs } from '@/testing'

import { ComponentFixture, TestBed } from '@angular/core/testing'
import { describe, expect, it } from 'vitest'

import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { DASHBOARD_MANAGER_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { DashboardManagerComponent } from '@/app/modules/status/dashboard-manager/dashboard-manager.component'
import { activeModalStub, fakeApi, fakeWs, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The modal where an admin makes dashboards and chooses who sees which.
 *
 * Everything it changes goes over the status socket and is reloaded afterwards, so the list always shows what the
 * server holds. Assignments are the one thing edited locally first: they are only sent when the admin saves, and only
 * for users that still exist.
 */
describe('dashboardManagerComponent', () => {
  let api: FakeApi
  let ws: FakeWs
  let io: FakeIoNamespace
  let modal: FakeModalService
  let toastr: ReturnType<typeof toastrStub>
  let activeModal: ReturnType<typeof activeModalStub>
  let fixture: ComponentFixture<DashboardManagerComponent>

  const users = [
    {
      id: 1,
      username: 'admin',
      name: 'Admin',
      admin: true,
    },
    {
      id: 2,
      username: 'kiosk',
      name: 'Hallway Kiosk',
      admin: false,
    },
    {
      id: 3,
      username: 'guest',
      name: 'Guest',
      admin: false,
    },
  ]

  let overview: { defaultId: string, dashboards: any[], assignments: Record<string, string> }

  async function settle() {
    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve()
    }
    fixture.detectChanges()
  }

  async function open() {
    TestBed.resetTestingModule()
    overview = {
      defaultId: 'default',
      dashboards: [
        { id: 'default', name: '', widgets: 3 },
        { id: 'kiosk-id', name: 'Kiosk', widgets: 1 },
      ],
      assignments: { kiosk: 'kiosk-id' },
    }
    api = fakeApi().respond('get', '/users', users)
    ws = fakeWs()
    io = ws.namespace('status')
    io.socket.respondTo('get-dashboards', () => overview)
    modal = modalServiceSpy()
    toastr = toastrStub()
    activeModal = activeModalStub()

    TestBed.configureTestingModule({
      imports: [DashboardManagerComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({ api, ws, modal, toastr, activeModal }),
        {
          provide: DASHBOARD_MANAGER_MODAL_DATA,
          useValue: { io },
        },
      ],
    })

    fixture = TestBed.createComponent(DashboardManagerComponent)
    fixture.detectChanges()
    await settle()
    return fixture.componentInstance
  }

  it('loads the dashboards, the users and who sees which', async () => {
    const manager = await open()

    expect(manager.loading()).toBe(false)
    expect(manager.dashboards().map(d => d.id)).toEqual(['default', 'kiosk-id'])
    expect(manager.users().map(u => u.username)).toEqual(['admin', 'kiosk', 'guest'])
    expect(manager.assignmentFor('kiosk')).toBe('kiosk-id')
    expect(manager.assignmentFor('guest')).toBe('default')
    expect(manager.usersOf('default')).toBe(2)
    expect(manager.usersOf('kiosk-id')).toBe(1)
  })

  it('creates a dashboard as a copy of another, then reloads the list', async () => {
    const manager = await open()
    io.socket.respondTo('create-dashboard', (payload: any) => {
      overview.dashboards.push({ id: 'guest-id', name: payload.name, widgets: 3 })
      return { id: 'guest-id', name: payload.name, widgets: 3 }
    })

    manager.newName.set('  Guest ')
    manager.newCopyFrom.set('default')
    await manager.createDashboard()

    expect(io.socket.payloadsFor('create-dashboard')).toEqual([
      { name: 'Guest', copyFrom: 'default' },
    ])
    expect(manager.dashboards().map(d => d.name)).toContain('Guest')
    expect(manager.newName()).toBe('')
  })

  it('sends no source when the dashboard starts with the standard widgets', async () => {
    const manager = await open()
    io.socket.respondTo('create-dashboard', { id: 'x', name: 'Kiosk 2', widgets: 0 })

    manager.newName.set('Kiosk 2')
    await manager.createDashboard()

    expect(io.socket.payloadsFor('create-dashboard')).toEqual([
      { name: 'Kiosk 2', copyFrom: undefined },
    ])
  })

  it('shows the server\'s reason when a change is refused', async () => {
    const manager = await open()
    io.socket.respondTo('create-dashboard', { error: 'A dashboard called \'Kiosk\' already exists.' })

    manager.newName.set('Kiosk')
    await manager.createDashboard()

    expect(toastr.at('error')[0].message).toBe('A dashboard called \'Kiosk\' already exists.')
    // The name is kept so it can be corrected
    expect(manager.newName()).toBe('Kiosk')
  })

  it('renames a dashboard', async () => {
    const manager = await open()
    io.socket.respondTo('rename-dashboard', (payload: any) => {
      overview.dashboards[1].name = payload.name
      return { status: 'ok' }
    })

    manager.startRename(manager.dashboards()[1])
    manager.renameValue.set('Hallway')
    await manager.saveRename()

    expect(io.socket.payloadsFor('rename-dashboard')).toEqual([
      { id: 'kiosk-id', name: 'Hallway' },
    ])
    expect(manager.renamingId()).toBeNull()
    expect(manager.dashboards()[1].name).toBe('Hallway')
  })

  it('asks before deleting a dashboard', async () => {
    const manager = await open()
    io.socket.respondTo('delete-dashboard', { status: 'ok' })

    const done = manager.deleteDashboard(manager.dashboards()[1])
    expect(modal.lastOpened()?.content).toBe(ConfirmComponent)
    modal.lastOpened()!.ref.dismiss('cancel')
    await done

    expect(io.socket.payloadsFor('delete-dashboard')).toEqual([])
  })

  it('deletes a dashboard once confirmed', async () => {
    const manager = await open()
    io.socket.respondTo('delete-dashboard', () => {
      overview.dashboards.splice(1, 1)
      overview.assignments = {}
      return { status: 'ok' }
    })

    const done = manager.deleteDashboard(manager.dashboards()[1])
    modal.lastOpened()!.ref.close(true)
    await done

    expect(io.socket.payloadsFor('delete-dashboard')).toEqual([
      { id: 'kiosk-id' },
    ])
    expect(manager.dashboards().map(d => d.id)).toEqual(['default'])
    expect(manager.assignmentFor('kiosk')).toBe('default')
  })

  it('saves assignments only when asked, leaving out users on the default dashboard', async () => {
    const manager = await open()
    io.socket.respondTo('set-dashboard-assignments', (payload: any) => {
      overview.assignments = payload.assignments
      return { status: 'ok' }
    })

    expect(manager.assignmentsChanged()).toBe(false)
    manager.setAssignment('guest', 'kiosk-id')
    manager.setAssignment('kiosk', 'default')
    expect(manager.assignmentsChanged()).toBe(true)
    expect(io.socket.payloadsFor('set-dashboard-assignments')).toEqual([])

    await manager.saveAssignments()

    expect(io.socket.payloadsFor('set-dashboard-assignments')).toEqual([
      {
        assignments: { guest: 'kiosk-id' },
      },
    ])
    expect(manager.assignmentsChanged()).toBe(false)
  })

  it('keeps unsaved assignments when another change reloads the list', async () => {
    const manager = await open()
    io.socket.respondTo('rename-dashboard', { status: 'ok' })

    manager.setAssignment('guest', 'kiosk-id')
    manager.startRename(manager.dashboards()[1])
    manager.renameValue.set('Hallway')
    await manager.saveRename()

    expect(manager.assignmentFor('guest')).toBe('kiosk-id')
    expect(manager.assignmentsChanged()).toBe(true)
  })

  it('always closes rather than dismisses, so the page refreshes', async () => {
    const manager = await open()
    manager.close()
    expect(activeModal.close).toHaveBeenCalledWith(true)
  })
})
