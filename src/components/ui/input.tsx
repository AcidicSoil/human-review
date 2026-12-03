// Source: https://uiable.com/r/input.json
import { ComponentProps } from "react"

// third-party
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

const inputClasses = "disabled:bg-secondary-200/10 block w-full rounded-lg border border-border bg-input px-3 py-[.8rem] text-base placeholder:text-[#bec8d0] focus:border-primary focus:outline-none disabled:pointer-events-none dark:focus:border-primary"

function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        inputClasses,
        className
      )}
      {...props}
    />
  )
}

export { Input, inputClasses }
