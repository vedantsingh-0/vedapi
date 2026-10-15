import { useState, FormEvent, ChangeEvent } from "react";
import type { CreateSessionNoteInput } from "@/schedule/notes-api";

interface SessionNoteFormProps {
  /** Called on successful save */
  onSave: (input: CreateSessionNoteInput) => Promise<void>;
  /** Called when user cancels */
  onCancel: () => void;
  /** Whether a save is in progress */
  disabled?: boolean;
  /** Initial values for editing (not used in MVP - append-only) */
  initialValues?: Partial<CreateSessionNoteInput>;
}

export function SessionNoteForm({
  onSave,
  onCancel,
  disabled = false,
  initialValues = {},
}: SessionNoteFormProps) {
  const [values, setValues] = useState<CreateSessionNoteInput>({
    subjective: initialValues.subjective ?? "",
    objective: initialValues.objective ?? "",
    assessment: initialValues.assessment ?? "",
    plan: initialValues.plan ?? "",
  });
  const [errors, setErrors] = useState<Partial<Record<keyof CreateSessionNoteInput, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  function validate(): boolean {
    const newErrors: Partial<Record<keyof CreateSessionNoteInput, string>> = {};
    if (!values.subjective.trim()) newErrors.subjective = "Subjective is required";
    if (!values.objective.trim()) newErrors.objective = "Objective is required";
    if (!values.assessment.trim()) newErrors.assessment = "Assessment is required";
    if (!values.plan.trim()) newErrors.plan = "Plan is required";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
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
      await onSave(values);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSubmitting(false);
    }
  }

  function TextAreaField(
    props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
      label: string;
      name: keyof CreateSessionNoteInput;
      error?: string;
      rows?: number;
    }
  ) {
    const { label, name, error, rows = 4, ...rest } = props;
    return (
      <div className="mb-4">
        <label htmlFor={name} className="block text-sm font-medium text-gray-700 mb-1">
          {label}
        </label>
        <textarea
          id={name}
          name={name}
          value={values[name]}
          onChange={handleChange}
          rows={rows}
          disabled={disabled}
          className={`w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
            errors[name]
              ? "border-red-300 text-red-900 placeholder-red-300"
              : "border-gray-300 focus:border-blue-500 focus:ring-blue-500"
          } ${disabled ? "bg-gray-50 cursor-not-allowed" : ""}`}
          {...rest}
        />
        {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {submitError && (
        <div role="alert" className="mb-4 rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {submitError}
        </div>
      )}

      <TextAreaField
        label="Subjective"
        name="subjective"
        error={errors.subjective}
        placeholder="Patient's reported symptoms, concerns, and functional status..."
        rows={4}
      />

      <TextAreaField
        label="Objective"
        name="objective"
        error={errors.objective}
        placeholder="Observations, measurements, examination findings..."
        rows={4}
      />

      <TextAreaField
        label="Assessment"
        name="assessment"
        error={errors.assessment}
        placeholder="Clinical reasoning, diagnosis, progress assessment..."
        rows={4}
      />

      <TextAreaField
        label="Plan"
        name="plan"
        error={errors.plan}
        placeholder="Treatment plan, goals, follow-up, home exercise program..."
        rows={4}
      />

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
