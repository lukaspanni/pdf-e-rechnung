import { useEffect, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hasSeenOnboarding, saveOnboarding } from '@/lib/onboarding'

type Step = {
  title: string
  body: string
  detail: string
  link?: { href: string; text: string }
}

const steps: [Step, ...Array<Step>] = [
  {
    title: 'Willkommen bei PDF E-Rechnung',
    body: 'Diese kurze Einführung zeigt den Weg von einer bestehenden PDF-Rechnung zur Datei mit strukturierten Rechnungsdaten. Sie können sie jederzeit überspringen oder über „Einführung“ erneut öffnen.',
    detail:
      'Vorschläge können Fehler enthalten oder Angaben übersehen. Vergleichen Sie insbesondere den fälligen Betrag mit der Originalrechnung.',
  },
  {
    title: 'Was ist eine E-Rechnung?',
    body: 'Eine einfache PDF ist noch keine E-Rechnung. Eine E-Rechnung enthält strukturierte Daten, die Software verarbeiten kann. Bei ZUGFeRD werden diese Daten als XML mit der sichtbaren PDF kombiniert.',
    detail:
      'Bei Abweichungen sind die strukturierten Daten maßgeblich. Stimmen Sie das benötigte Format mit dem Empfänger ab.',
    link: {
      href: 'https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html',
      text: 'E-Rechnung: Fragen und Antworten des Bundesfinanzministeriums',
    },
  },
  {
    title: '1. PDF öffnen',
    body: 'Wählen Sie auf der Startseite „PDF öffnen“ oder ziehen Sie eine digitale PDF-Datei in das Feld. Die Anwendung liest den Text und schlägt Rechnungsdaten vor.',
    detail:
      'Die Ausgangsdatei muss für eine geprüfte PDF/A-Ausgabe geeignet sein; sie wird nicht automatisch in PDF/A umgewandelt.',
  },
  {
    title: '2. Daten sorgfältig prüfen',
    body: 'Vergleichen und ergänzen Sie die vorgeschlagenen Angaben anhand der gesamten Originalrechnung. Prüfen Sie insbesondere Absender, Empfänger, Positionen, Steuer und Beträge.',
    detail:
      'Prüfen Sie den tatsächlich fälligen Betrag und die Zahlungsangaben gesondert. Erkennung und Bestätigung ersetzen keine vollständige Prüfung.',
  },
  {
    title: '3. Export und Weitergabe',
    body: 'Nach den erforderlichen Bestätigungen können Sie die Datei erzeugen und herunterladen. Geben Sie sie anschließend selbst an den Empfänger weiter.',
    detail:
      'Die PDF/A-Prüfung ist standardmäßig übersprungen. Ohne sie sind PDF/A- und vollständige ZUGFeRD-Konformität nicht nachgewiesen. Auch eine bestandene Prüfung garantiert keine Übereinstimmung von PDF und XML.',
    link: {
      href: 'https://e-rechnung-bund.de/faq',
      text: 'E-Rechnung in der Bundesverwaltung: FAQ',
    },
  },
]

export function Onboarding() {
  const [open, setOpen] = useState(() => !hasSeenOnboarding())
  const [step, setStep] = useState(0)
  const [storageProblem, setStorageProblem] = useState(false)
  const current = steps[step] ?? steps[0]

  useEffect(() => {
    function restart() {
      setStep(0)
      setOpen(true)
    }
    window.addEventListener('restart-onboarding', restart)
    return () => window.removeEventListener('restart-onboarding', restart)
  }, [])

  function finish(result: 'completed' | 'skipped') {
    setStorageProblem(!saveOnboarding(result))
    setOpen(false)
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setStep(0)
          setOpen(true)
        }}
      >
        <CircleHelp aria-hidden="true" />
        Einführung
      </Button>
      {storageProblem && (
        <p role="status" className="text-sm text-red-700">
          Einführung konnte nicht gespeichert werden und erscheint beim nächsten
          Start möglicherweise erneut.
        </p>
      )}
      <Dialog open={open} onOpenChange={(next) => !next && finish('skipped')}>
        <DialogContent>
          <DialogHeader aria-live="polite" aria-atomic="true">
            <p className="text-sm text-stone-600">
              Schritt {step + 1} von {steps.length}
            </p>
            <DialogTitle>{current.title}</DialogTitle>
            <DialogDescription>{current.body}</DialogDescription>
          </DialogHeader>
          <div className="border-l-2 border-stone-400 pl-3 text-sm text-stone-800">
            {current.detail}
          </div>
          {current.link && (
            <a
              className="text-sm text-stone-800 underline underline-offset-2 hover:text-stone-950"
              href={current.link.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {current.link.text} (öffnet neues Fenster)
            </a>
          )}
          <DialogFooter className="flex-wrap justify-between">
            <Button variant="ghost" onClick={() => finish('skipped')}>
              Überspringen
            </Button>
            <div className="flex gap-2">
              {step > 0 && (
                <Button variant="outline" onClick={() => setStep(step - 1)}>
                  Zurück
                </Button>
              )}
              {step < steps.length - 1 ? (
                <Button onClick={() => setStep(step + 1)}>Weiter</Button>
              ) : (
                <Button onClick={() => finish('completed')}>Fertig</Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
