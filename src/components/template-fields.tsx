"use client";

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { TreatmentTemplateField } from '@/config/treatmentTemplates';

export type TemplateValue = string | number | boolean;

// The inputs of a care note template (Care Note Templates): used for a care note on a patient
// and for the findings of a test on a quick visit, so both look and work the same way.
export function TemplateFields({ fields, values, onChange, idPrefix = 'templateField', showRequired = true }: {
  fields: TreatmentTemplateField[];
  values: Record<string, TemplateValue>;
  onChange: (fieldId: string, value: TemplateValue) => void;
  idPrefix?: string;
  showRequired?: boolean;
}) {
  return (
    <>
      {fields.map(field => {
        const id = `${idPrefix}-${field.fieldId}`;
        return (
          <div key={field.fieldId}>
            <Label htmlFor={id}>{field.label}{showRequired && field.required ? ' *' : ''}</Label>
            {field.fieldType === 'textarea' ? (
              <Textarea id={id} rows={3} placeholder={field.placeholder} value={String(values[field.fieldId] ?? '')} onChange={e => onChange(field.fieldId, e.target.value)} />
            ) : field.fieldType === 'select' && field.options ? (
              <Select onValueChange={value => onChange(field.fieldId, value)} value={String(values[field.fieldId] ?? '')}>
                <SelectTrigger id={id}><SelectValue placeholder={field.placeholder || `Select ${field.label}`} /></SelectTrigger>
                <SelectContent>
                  {field.options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input id={id} type={field.fieldType} placeholder={field.placeholder} min={field.fieldType === 'number' ? 0 : undefined}
                value={String(values[field.fieldId] ?? '')}
                onChange={e => onChange(field.fieldId, field.fieldType === 'number' ? parseFloat(e.target.value) || '' : e.target.value)} />
            )}
          </div>
        );
      })}
    </>
  );
}

// A filled-in template as label/value pairs (a select shows its option's label), leaving out blanks.
export function templateFindings(fields: TreatmentTemplateField[], values: Record<string, TemplateValue>): Array<{ label: string; value: string }> {
  return fields.flatMap(field => {
    const raw = values[field.fieldId];
    if (raw === undefined || raw === null || String(raw).trim() === '') return [];
    const shown = field.fieldType === 'select' ? field.options?.find(o => o.value === raw)?.label ?? String(raw) : String(raw);
    return [{ label: field.label, value: shown }];
  });
}
