// portal.tsx —— 弹层类组件(Dialog/Select/Dropdown/Popover/Tooltip…)的 Portal 落点。【契约件,别删】
//
// 为什么必须有它:Radix(shadcn 组件的基座)默认把弹层 Portal 到 document.body,会跑出本 app 的
// .app-root 容器。而本平台的主题(theme.css 的 CSS 变量 + Tailwind 的 --tw-* 初始化)全被作用域到
// .app-root(见 theme.css 头注 + runner 的 scope-globals-to-app-root 插件)。弹层一旦出了 .app-root,
// token 变量与 --tw-* 全丢 → 背景/圆角/transform/max-width 全失效(实测:Dialog 变全宽横条)。
// 解法分两路:
//  ① Select/Popover 等锚点浮层仍落进本 app 的 .app-root,由 usePortalRoot() 提供;
//  ② Dialog 落进应用主画布直属的 modal root,由 useModalPortalRoot() 提供。modal root 同样带
//     .app-root 主题作用域,但不再困在页面内容的 overflow/stacking context 里。
// 这样模态只遮住应用画布(含面包屑),不会伸进右侧 Agent,嵌套 Select 又能自然画在 Dialog 上方。
//
// ⚠️ 副作用与兜底(别删 ensurePointerEventsEscape):Radix 弹层打开时会给 document.body 加 inline
// `pointer-events:none` 来屏蔽弹层外交互——这套机制假设弹层 Portal 在 body 直下(它自己会"挖洞")。
// 我们把 Portal 改落 .app-root 后,body 的 none 会级联进 .app-root 子树,把弹层自己也一起屏蔽,
// 表现为「点一下筛选下拉 → 整页卡死,连选项都点不动」(dev02 testapp-a/b/c 实栽:面板已渲染、
// 选项齐全、无 console 报错,但 getComputedStyle(选项).pointerEvents === 'none')。
// 解法:注入一条全局规则,让 Radix 的 portal 层(popper 定位 wrapper 及各弹层内容)恢复
// pointer-events:auto,切断那条级联。
// 注:选择器【不加 .app-root 前缀】——容器类名属于宿主约定,不该被这条兜底规则绑死;
// 这些 data-radix-* / role 选择器本身已足够特异,只命中 Radix 弹层。只在浏览器端注入一次。
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'

const ESCAPE_STYLE_ID = 'omni-portal-pointer-events-escape'

/** 注入一次:让 Radix 弹层不被 body 的 pointer-events:none 级联屏蔽(见文件头注)。 */
function ensurePointerEventsEscape(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById(ESCAPE_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = ESCAPE_STYLE_ID
  style.textContent = [
    // Radix popper 定位层(Select/Dropdown/Popover/Tooltip 的 content wrapper)
    '[data-radix-popper-content-wrapper]',
    // 各弹层内容本体
    '[data-radix-select-content]',
    '[data-radix-select-viewport]',
    '[data-radix-dropdown-menu-content]',
    '[data-radix-popover-content]',
    '[data-radix-tooltip-content]',
    '[role="listbox"]',
    '[role="menu"]',
    '[role="dialog"]',
  ].join(',\n') + ' { pointer-events: auto !important; }'
  document.head.appendChild(style)
}
type PortalRoots = {
  floatingRoot: HTMLElement | null
  modalRoot: HTMLElement | null
}

const Ctx = createContext<PortalRoots | null>(null)

export function PortalRootProvider({ el, children }: { el: HTMLElement | null; children: ReactNode }) {
  const parent = useContext(Ctx)
  const [modalRoot, setModalRoot] = useState<HTMLElement | null>(null)
  useEffect(() => { ensurePointerEventsEscape() }, [])

  useLayoutEffect(() => {
    // 嵌套 Provider(例如 native dialog 或 Radix Dialog 内部)只切浮层宿主,沿用外层 modal root。
    if (parent || !el) return
    const canvas = el.closest<HTMLElement>('[data-omni-app-canvas], .omni-app-main')
    if (!canvas) {
      setModalRoot(el)
      return
    }
    const host = document.createElement('div')
    host.className = 'app-root omni-app-modal-root'
    host.dataset.omniAppModalRoot = ''
    host.dataset.app = el.dataset.app ?? ''
    Object.assign(host.style, {
      position: 'absolute',
      inset: '0',
      // .app-root 同时提供主题变量和白色画布；这里仅借主题作用域，宿主自身必须透明。
      background: 'transparent',
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: 'var(--z-app-modal, 50)',
    })
    canvas.appendChild(host)
    setModalRoot(host)
    return () => {
      setModalRoot(null)
      host.remove()
    }
  }, [el, parent])

  const roots: PortalRoots = {
    floatingRoot: el,
    modalRoot: parent?.modalRoot ?? modalRoot ?? el,
  }
  return <Ctx.Provider value={roots}>{children}</Ctx.Provider>
}

/** 当前作用域的锚点浮层宿主。 */
export function usePortalRoot(): HTMLElement | undefined {
  return useContext(Ctx)?.floatingRoot || undefined
}

/** 应用模态宿主；位于应用主画布直属层，不进入右侧 Agent。 */
export function useModalPortalRoot(): HTMLElement | undefined {
  const roots = useContext(Ctx)
  return roots?.modalRoot || roots?.floatingRoot || undefined
}

type FloatingLayerProps = {
  anchor: HTMLElement | null
  children: ReactNode
  className?: string
  align?: 'start' | 'end'
  matchAnchorWidth?: boolean
  offset?: number
  layerRef?: Ref<HTMLDivElement>
}

/**
 * 量出本元素 `position: fixed` 坐标系的原点在视口的哪个位置。【浮层定位的地基,别删】
 *
 * ⚠️ 为什么需要它(2026-08-18 实栽):按 CSS 规范,祖先只要带 transform / filter / perspective /
 * backdrop-filter / will-change / contain 之类,它就成为 fixed 后代的【包含块】——fixed 不再相对视口,
 * 而是相对那个祖先。壳子的侧边面板就带常驻 transform(`.omni-side-panel` 写死 translateX(0) 供关闭态
 * 过渡;`.omni-panel-content-enter` 用 animation-fill-mode:both 让末帧永久保留),两者算出来都是单位
 * 矩阵、视觉上等于没有,却足以改变包含块。于是「按视口坐标算好直接塞给 fixed」的浮层整体偏移一个
 * 面板左上角的量,直接飞出屏幕(实测 left 1497 → 2745,视口才 1728 宽,表现为「点了没反应」)。
 *
 * ⚠️ 为什么是【测】不是【推导】:枚举"哪些 CSS 属性会造成包含块"是在给宿主的行为建模——清单会过时
 * (浏览器还在加新属性),而且我们无法预知壳子将来加什么。这里改成读回浏览器的实际结果:
 * 浮层的 top/left 是我们自己设的数值,元素实际落在哪由 getBoundingClientRect 给出,两者相减就是原点。
 * **不需要知道是谁、因为什么改了包含块,这个等式都成立**——宿主怎么变都不用回来改这里。
 */
function originOf(layer: HTMLElement): { x: number; y: number } {
  const cs = getComputedStyle(layer)
  const setTop = Number.parseFloat(cs.top)
  const setLeft = Number.parseFloat(cs.left)
  const rect = layer.getBoundingClientRect()
  // rect = 原点 + 我们设的 top/left ⇒ 原点 = rect - 我们设的值。
  // top/left 解析不出数值(auto 等异常态)时退回 0 = 按视口算,与历史行为一致。
  return {
    x: Number.isFinite(setLeft) ? rect.left - setLeft : 0,
    y: Number.isFinite(setTop) ? rect.top - setTop : 0,
  }
}

/** 浮层是否整体落在视口外(兜底自检用;宽 0 = 还没量到,不判)。 */
function isOffscreen(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return false
  return r.right <= 0 || r.left >= window.innerWidth || r.bottom <= 0 || r.top >= window.innerHeight
}

/**
 * 自定义选择器与日期面板的唯一浮层出口：Portal 脱离 overflow 裁剪，fixed 脱离局部层叠上下文。
 * 面板按应用可视区域自动向上/下展开，并在左右边界内收口。
 */
export function FloatingLayer({
  anchor,
  children,
  className,
  align = 'start',
  matchAnchorWidth = true,
  offset = 4,
  layerRef,
}: FloatingLayerProps) {
  const portalRoot = usePortalRoot()
  const localRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>({
    position: 'fixed',
    top: 0,
    left: 0,
    visibility: 'hidden',
    zIndex: 'var(--z-floating)',
    // Modal root intentionally disables hits on its empty canvas; real floating panels must opt back in.
    pointerEvents: 'auto',
  })

  const setRefs = useCallback((node: HTMLDivElement | null) => {
    localRef.current = node
    if (typeof layerRef === 'function') layerRef(node)
    else if (layerRef) layerRef.current = node
  }, [layerRef])

  const update = useCallback(() => {
    const layer = localRef.current
    if (!anchor || !layer) return
    const trigger = anchor.getBoundingClientRect()
    const app = anchor.closest('.app-root')?.getBoundingClientRect()
    const inset = 8
    const leftBound = Math.max(0, app?.left ?? 0) + inset
    const rightBound = Math.min(window.innerWidth, app?.right ?? window.innerWidth) - inset
    const topBound = Math.max(0, app?.top ?? 0) + inset
    const bottomBound = Math.min(window.innerHeight, app?.bottom ?? window.innerHeight) - inset
    const maxWidth = Math.max(0, rightBound - leftBound)
    const layerRect = layer.getBoundingClientRect()
    const layerHeight = layerRect.height
    const spaceBelow = bottomBound - trigger.bottom - offset
    const spaceAbove = trigger.top - topBound - offset
    const above = spaceBelow < layerHeight && spaceAbove > spaceBelow
    const rawTop = above
      ? Math.max(topBound, trigger.top - offset - layerHeight)
      : Math.min(trigger.bottom + offset, bottomBound - layerHeight)
    const top = Math.max(topBound, rawTop)
    const layerWidth = Math.min(matchAnchorWidth ? trigger.width : (layerRect.width || trigger.width), maxWidth)
    const naturalLeft = align === 'end' ? trigger.right - layerWidth : trigger.left
    const left = Math.min(Math.max(naturalLeft, leftBound), Math.max(leftBound, rightBound - layerWidth))

    // 上面全程按【视口坐标】算(getBoundingClientRect 就是视口系)。下面换算到本元素 fixed 的
    // 真实坐标系——见 originOf 的注释:我们【测】而不是【推导】,所以不管宿主用什么手段改的包含块都成立。
    const origin = originOf(layer)

    setPosition({
      position: 'fixed',
      top: top - origin.y,
      left: left - origin.x,
      width: matchAnchorWidth ? layerWidth : undefined,
      maxWidth,
      visibility: 'visible',
      zIndex: 'var(--z-floating)',
      pointerEvents: 'auto',
    })
  }, [align, anchor, matchAnchorWidth, offset])

  useLayoutEffect(() => {
    update()
    if (!anchor || !localRef.current) return
    const observer = new ResizeObserver(update)
    observer.observe(anchor)
    observer.observe(localRef.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, update])

  // 兜底自检:定位提交后复测一次,浮层真跑到视口外就再校准一次并【响亮报错】。
  // 上面的自校准已经覆盖了已知成因,这一层是为【未知成因】准备的——本次事故的最坏之处不是算错了,
  // 而是「渲染了、可见、有内容,却在屏幕外」,前端无报错、用例全绿、部署全绿,只有真人点了才发现。
  // 有了这层,同类问题至少会在控制台留下证据,不会再静默。重试只做一次,避免死循环。
  const recoveredRef = useRef(false)
  useEffect(() => {
    const layer = localRef.current
    if (!layer || position.visibility !== 'visible') return
    if (!isOffscreen(layer)) { recoveredRef.current = false; return }
    if (recoveredRef.current) return
    recoveredRef.current = true
    console.error(
      '[FloatingLayer] 浮层落在视口外,已重新校准。多半是宿主容器改变了 fixed 的包含块;'
      + '若反复出现,请检查浮层祖先链上的 transform / filter / contain 等属性。',
      { rect: layer.getBoundingClientRect(), viewport: { w: window.innerWidth, h: window.innerHeight } },
    )
    update()
  }, [position, update])

  if (!portalRoot) return null
  return createPortal(
    <div ref={setRefs} data-omni-floating-layer className={className} style={position}>{children}</div>,
    portalRoot,
  )
}
