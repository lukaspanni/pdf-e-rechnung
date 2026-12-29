import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'

export type SettingsCategory =
  'export' | 'patterns' | 'defaults' | 'profile' | 'draft' | 'help'

export function SettingsSidebar({
  category,
  onSelect,
  showPdfaValidationSetting,
  invalid,
}: {
  category: SettingsCategory
  onSelect: (category: SettingsCategory) => void
  showPdfaValidationSetting: boolean
  invalid: ReadonlyArray<SettingsCategory>
}) {
  const categories: Array<readonly [SettingsCategory, string]> = [
    ...(showPdfaValidationSetting ? [['export', 'Export'] as const] : []),
    ['patterns', 'Rechnungsnummern'],
    ['defaults', 'Positionsvorschläge'],
    ['profile', 'Rechnungssteller'],
    ['draft', 'Lokale Entwürfe'],
    ['help', 'Hilfe'],
  ]
  return (
    <Sidebar className="min-w-0 shrink-0 border-b border-stone-200 sm:w-52 sm:border-r sm:border-b-0">
      <SidebarContent
        aria-label="Einstellungskategorien"
        className="w-full p-3"
      >
        <SidebarMenu className="w-max flex-row sm:w-full sm:flex-col">
          {categories.map(([id, label]) => (
            <SidebarMenuItem key={id} className="shrink-0">
              <SidebarMenuButton
                type="button"
                isActive={category === id}
                aria-current={category === id ? 'page' : undefined}
                onClick={() => onSelect(id)}
                className="whitespace-nowrap"
              >
                {label}
                {invalid.includes(id) && (
                  <span className="text-red-700">(Fehler)</span>
                )}
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarContent>
    </Sidebar>
  )
}
