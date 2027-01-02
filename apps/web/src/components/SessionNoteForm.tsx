import { useState, type FormEvent, type ChangeEvent } from "react";
import type { CreateSessionNoteInput } from "@/schedule/notes-api";

interface SessionNoteFormProps {
  /** Called on successful save */
  onSave: (input: CreateSessionNoteInput) => Promise<void>;
  /** Called when user cancels */
  onCancel: () => void;
  /** Whether a save is in progress */
  disabled?: boolean;
  onDirty?: () => void;
  /** Initial values for editing (not used in MVP - append-only) */
  initialValues?: Partial<CreateSessionNoteInput>;
}

export function SessionNoteForm({
  onSave,
  onCancel,
  disabled = false,
  onDirty,
  initialValues = {},
}: SessionNoteFormProps) {
  const [values, setValues] = useState<CreateSessionNoteInput>({
    subjective: initialValues.subjective ?? "",
    objective: initialValues.objective ?? "",
    assessment: initialValues.assessment ?? "",
    plan: initialValues.plan ?? "",
  });
  const [errors, setErrors] = useState<
    Partial<Record<keyof CreateSessionNoteInput, string>>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  function validate(): boolean {
    const newErrors: Partial<Record<keyof CreateSessionNoteInput, string>> = {};
    if (!values.subjective.trim())
      newErrors.subjective = "Subjective is required";
    if (!values.objective.trim()) newErrors.objective = "Objective is required";
    if (!values.assessment.trim())
      newErrors.assessment = "Assessment is required";
    if (!values.plan.trim()) newErrors.plan = "Plan is required";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    onDirty?.();
    const { name, value } = e.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    if (errors[name as keyof CreateSessionNoteInput]) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSave({
        subjective: values.subjective.trim(),
        objective: values.objective.trim(),
        assessment: values.assessment.trim(),
        plan: values.plan.trim(),
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Could not save the note.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {submitError && (
        <div
          role="alert"
          className="mb-4 rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700"
        >
          {submitError}
        </div>
      )}

      {(
        [
          ["subjective", "Subjective", "What the patient reported"],
          ["objective", "Objective", "Observations and measurements"],
          ["assessment", "Assessment", "Clinical findings and progress"],
          ["plan", "Plan", "Next steps and follow-up"],
        ] as const
      ).map(([name, label, placeholder]) => (
        <div key={name}>
          <label htmlFor={name} className="block text-sm font-medium mb-1">
            {label}
          </label>
          <textarea
            id={name}
            name={name}
            value={values[name]}
            onChange={handleChange}
            rows={3}
            maxLength={5000}
            disabled={disabled || submitting}
            placeholder={placeholder}
            aria-invalid={!!errors[name]}
            aria-describedby={errors[name] ? name + "-error" : undefined}
            className="w-full rounded-md border px-3 py-2 text-sm"
          />
          {errors[name] && (
            <p
              role="alert"
              id={name + "-error"}
              className="text-sm text-red-700"
            >
              {errors[name]}
            </p>
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-3 pt-2">
        <button
          type="submit"
          disabled={disabled || submitting}
          className="rounded-md bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {submitting ? "Saving..." : "Save Note"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="rounded-md border border-gray-300 px-5 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
