import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { cn } from '../ui'
import { RiCloseLine } from '../remix-icons'
import { PortalRootProvider, useModalPortalRoot } from '../portal'

export const Drawer = DialogPrimitive.Root
export const DrawerTrigger = DialogPrimitive.Trigger
export const DrawerClose = DialogPrimitive.Close
export function DrawerTitle({ className, ...props }: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title {...props} className={cn('m-0 pr-6 text-lg font-semibold', className)} />
}
export function DrawerDescription({ className, ...props }: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description {...props} className={cn('m-0 text-sm text-muted-foreground', className)} />
}

/** Side panel using the same scoped modal host and focus behavior as Dialog. */
export const DrawerContent = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { side?: 'left' | 'right' }
>(({ side = 'right', className, children, style, ...props }, ref) => {
  const root = useModalPortalRoot()
  const scoped = root?.hasAttribute('data-omni-app-modal-root') ?? false
  return <DialogPrimitive.Portal container={root}>
    <PortalRootProvider el={root ?? null}>
      <DialogPrimitive.Overlay className={cn('pointer-events-auto inset-0 bg-black/50', scoped ? 'absolute' : 'fixed')}
        style={{zIndex:scoped ? 0 : 'var(--z-floating)'}} />
      <DialogPrimitive.Content {...props} ref={ref}
        className={cn('pointer-events-auto inset-y-0 flex w-[calc(100%-2rem)] max-w-md flex-col gap-4 overflow-y-auto border-border bg-card p-6 shadow-[var(--shadow-float)]',
          scoped ? 'absolute' : 'fixed', side === 'left' ? 'left-0 border-r' : 'right-0 border-l', className)}
        style={{zIndex:scoped ? 10 : 'var(--z-floating)',...style}}>
        {children}
        <DialogPrimitive.Close type="button" aria-label="Close interview minutes" className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><RiCloseLine aria-hidden="true" className="h-4 w-4" /></DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </PortalRootProvider>
  </DialogPrimitive.Portal>
})
DrawerContent.displayName = 'DrawerContent'
