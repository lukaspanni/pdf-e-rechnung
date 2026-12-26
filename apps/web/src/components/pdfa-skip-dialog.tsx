import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function PdfaSkipDialog({
  open,
  onOpenChange,
  onConfirm,
  disabled,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  disabled: boolean
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>PDF/A-Prüfung überspringen?</DialogTitle>
          <DialogDescription>
            Nur für diesen Export wird die PDF/A-3b-Prüfung übersprungen. Die
            Datei ist möglicherweise nicht PDF/A-konform und ist nicht als
            ZUGFeRD-konform nachgewiesen – auch wenn Metadaten etwas anderes
            ausweisen. Rechnungs- und XML-Prüfungen bleiben aktiv. Verwenden Sie
            die Datei nur, wenn Sie dieses Risiko akzeptieren.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Abbrechen
          </Button>
          <Button
            disabled={disabled}
            onClick={() => {
              onOpenChange(false)
              onConfirm()
            }}
          >
            Einmalig ungeprüft exportieren
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
