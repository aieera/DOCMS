import { vi } from 'vitest'

// jsdom has no IntersectionObserver. This one records how each observer was built and what it
// watches, and `fire` plays a report of an observed element. `install()` in a `beforeEach`,
// `uninstall()` in an `afterEach`. A real observer reports an element that is already in range as
// soon as it starts watching it; `autoIntersect = true` plays that (as a microtask), for the tests
// of what an observer that is built again does.
export class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  static autoIntersect = false

  /** The observers that are still watching something (not disconnected). */
  static get live(): FakeIntersectionObserver[] {
    return FakeIntersectionObserver.instances.filter((o) => !o.disconnected)
  }

  static install() {
    FakeIntersectionObserver.instances = []
    FakeIntersectionObserver.autoIntersect = false
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  }

  static uninstall() {
    vi.unstubAllGlobals()
    FakeIntersectionObserver.instances = []
    FakeIntersectionObserver.autoIntersect = false
  }

  observed: Element[] = []
  disconnected = false

  constructor(
    private callback: IntersectionObserverCallback,
    public options: IntersectionObserverInit | undefined,
  ) {
    FakeIntersectionObserver.instances.push(this)
  }

  observe = (el: Element) => {
    this.observed.push(el)
    if (FakeIntersectionObserver.autoIntersect) {
      queueMicrotask(() => {
        if (!this.disconnected) this.fire(true, el)
      })
    }
  }
  unobserve = vi.fn()
  disconnect = () => {
    this.disconnected = true
  }
  takeRecords = () => []

  /** Reports the observed element (the first, or `target`) as intersecting or not. */
  fire(isIntersecting: boolean, target: Element | undefined = this.observed[0]) {
    this.callback([{ isIntersecting, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
}
