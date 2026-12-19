import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/m3e/card";
import { Icon } from "@/components/m3e/icon";

type SettingsCardProps = {
  title: string;
  description: string;
  icon: string;
  action?: ReactNode;
  children: ReactNode;
};

/** Shared Material 3 settings card: tonal icon, title, supporting text, body. */
export function SettingsCard({ title, description, icon, action, children }: SettingsCardProps) {
  return (
    <Card variant="filled" className="bg-surface-container-low">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
              <Icon name={icon} />
            </div>
            <div className="min-w-0">
              <CardTitle>{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </div>
          {action}
        </div>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
