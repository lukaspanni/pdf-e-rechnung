import { Button } from '@/components/ui/button'

export function SettingsHelp({
  hidden,
  onRestart,
}: {
  hidden: boolean
  onRestart: () => void
}) {
  return (
    <section hidden={hidden} aria-labelledby="settings-help-heading">
      <h3 id="settings-help-heading" className="mb-2 text-sm font-medium">
        Einführung
      </h3>
      <p className="mb-3 text-sm text-stone-700">
        Die Einführung erneut von Anfang an öffnen. Ungespeicherte Einstellungen
        werden verworfen.
      </p>
      <Button type="button" variant="outline" onClick={onRestart}>
        Einführung erneut starten
      </Button>
    </section>
  )
}
