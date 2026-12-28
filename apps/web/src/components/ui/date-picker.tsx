"use client";

import * as React from "react";
import { CalendarIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

export type DatePickerProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">;

/** Date picker native yang aksesibel; bisa diganti komponen kalender saat butuh rentang. */
const DatePicker = React.forwardRef<HTMLInputElement, DatePickerProps>(
  ({ className, ...props }, ref) => (
    <div className="relative">
      <CalendarIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input ref={ref} type="datetime-local" className={cn("pl-9", className)} {...props} />
    </div>
  ),
);
DatePicker.displayName = "DatePicker";

export { DatePicker };
