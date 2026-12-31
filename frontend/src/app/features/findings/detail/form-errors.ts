import { AbstractControl, ValidatorFn } from '@angular/forms';

/** Something has to be written, and blanks are nothing. */
export const filled: ValidatorFn = (control) =>
  String(control.value ?? '').trim() ? null : { required: true };

/** A rule in words: `wrong` gives what is not right about the text, or nothing. */
export function rule(wrong: (text: string) => string): ValidatorFn {
  return (control) => {
    const text = wrong(String(control.value ?? ''));
    return text ? { text } : null;
  };
}

/** What is not right about a field, to stand below it. */
export function errorText(control: AbstractControl): string {
  const errors = control.errors;
  if (!errors) return '';
  if (errors['required']) return 'This is needed';
  const long = errors['maxlength'] as { requiredLength: number; actualLength: number } | undefined;
  if (long) return `At most ${long.requiredLength} characters. These are ${long.actualLength}`;
  return String(errors['text'] ?? 'This is not right');
}
