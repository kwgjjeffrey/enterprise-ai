// select.tsx —— shadcn/ui 的 Select(copy-in;基于 @radix-ui/react-select)。
// 无头行为(键盘导航/焦点/无障碍/受控)全在 Radix,自绘皮肤全在这里——弹层受主题控制,不泄漏系统外观。
//
// 本 app 适配(与 shadcn 原版仅两处差异,new_component 拷入即已接好):
//  ① cn 从本 app 的 '../ui' 引;② SelectContent 的 Portal 传 container={usePortalRoot()}
//     (落进 .app-root,类名里的 bg-popover/border-input/bg-accent 才拿得到本 app 品牌 token)。
import * as React from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
import { RiArrowDownSLine, RiArrowUpSLine } from '../remix-icons'
import { cn, controlCls } from '../ui'
import { usePortalRoot } from '../portal'

export const Select = SelectPrimitive.Root
export const SelectGroup = SelectPrimitive.Group
export const SelectValue = SelectPrimitive.Value

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      // 外壳消费 ui.tsx 的 controlCls 单源(阴影/圆角/边框/字号全族统一,别在这加私货)
      controlCls,
      'flex items-center justify-between whitespace-nowrap data-[placeholder]:text-muted-foreground data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1',
      className,
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild><RiArrowDownSLine className="h-4 w-4 opacity-50" /></SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
))
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = 'popper', style, ...props }, ref) => (
  <SelectPrimitive.Portal container={usePortalRoot()}>
    <SelectPrimitive.Content
      ref={ref}
      className={cn(
        // ⚠️ pointer-events-auto 是【必需】的,别删:Radix Select 打开时会给 document.body 加
        // inline `pointer-events:none`(屏蔽弹层外交互),只在它自己 Portal 到 body 的默认路径上
        // 才会被正确"挖洞"恢复。本 app 把 Portal 改落 .app-root(见 portal.tsx:主题 token 作用域),
        // body 的 none 会级联进 .app-root 子树 → 连弹层自己都失去命中能力,
        // 表现为「点一下筛选下拉,整页卡死、选项点不动」(dev02 testapp-a/b/c 实栽)。
        // 这里显式恢复本弹层的命中能力,切断那条级联。
        'pointer-events-auto relative max-h-[min(24rem,var(--radix-select-content-available-height))] min-w-[8rem] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-[var(--shadow-float)]',
        position === 'popper' && 'data-[side=bottom]:translate-y-1',
        className,
      )}
      position={position}
      style={{ zIndex: 'var(--z-floating)', ...style }}
      {...props}
    >
      <SelectPrimitive.ScrollUpButton className="flex cursor-default items-center justify-center py-1">
        <RiArrowUpSLine className="h-4 w-4" />
      </SelectPrimitive.ScrollUpButton>
      <SelectPrimitive.Viewport className={cn('p-1', position === 'popper' && 'w-full min-w-[var(--radix-select-trigger-width)]')}>
        {children}
      </SelectPrimitive.Viewport>
      <SelectPrimitive.ScrollDownButton className="flex cursor-default items-center justify-center py-1">
        <RiArrowDownSLine className="h-4 w-4" />
      </SelectPrimitive.ScrollDownButton>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
))
SelectContent.displayName = SelectPrimitive.Content.displayName

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      'relative flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-primary/[0.035] focus:text-foreground data-[state=checked]:bg-primary/[0.035] data-[state=checked]:text-primary data-[state=checked]:focus:text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
      className,
    )}
    {...props}
  >
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
))
SelectItem.displayName = SelectPrimitive.Item.displayName
