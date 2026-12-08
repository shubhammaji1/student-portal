import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const buttonVariants=cva('inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',{
  variants:{variant:{default:'bg-portal-forest text-white hover:bg-[#183b2b]',outline:'border border-[#dfe5de] bg-transparent text-[#607067] hover:bg-[#f5f7f4]',secondary:'bg-[#edf2eb] text-[#345943] hover:bg-[#e3ece1]',ghost:'text-[#52735a] hover:bg-[#edf3ec]'},size:{default:'h-10 px-4 py-2',sm:'h-9 px-3',lg:'h-11 px-6'}},defaultVariants:{variant:'default',size:'default'}
});
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>,VariantProps<typeof buttonVariants>{asChild?:boolean}
export const Button=React.forwardRef<HTMLButtonElement,ButtonProps>(({className,variant,size,...props},ref)=><button ref={ref} className={cn(buttonVariants({variant,size}),className)} {...props}/>);
Button.displayName='Button';
