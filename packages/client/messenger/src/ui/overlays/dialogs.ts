import type { ActionTone } from "../primitives/vocabulary";
import { createSlot } from "./slot";

export type ConfirmOptions = {
  title: string;
  message?: string;
  /** The words of the button that goes ahead: "Delete". */
  confirmLabel: string;
  /** `destructive` when going ahead loses something. */
  tone?: ActionTone;
  cancelLabel?: string;
};

/** One of the choices a `choose` dialog offers. */
type DialogChoice = { key: string; label: string; tone?: ActionTone };

export type ChooseOptions = {
  title: string;
  message?: string;
  choices: readonly DialogChoice[];
  cancelLabel?: string;
};

export type TellOptions = {
  title: string;
  message?: string;
  /** The words of the one button: "OK" by default. */
  okLabel?: string;
};

export type PromptOptions = {
  title: string;
  message?: string;
  /** The text asked for: its screen-reader name and placeholder, and what it starts with. */
  field: { label: string; initial?: string };
  confirmLabel: string;
  cancelLabel?: string;
};

/** A dialog's buttons and field as the host draws them. */
export type DialogRequest = {
  title: string;
  message?: string;
  actions: readonly {
    label: string;
    tone: ActionTone;
    run: (text: string) => void;
  }[];
  field?: { label: string; initial: string };
  cancelLabel: string;
  onCancel: () => void;
};

/** The request on screen; `DialogHost` draws it. */
export const dialogSlot = createSlot<DialogRequest>();

const ask = <T>(build: (settle: (value: T) => void) => DialogRequest) =>
  new Promise<T>((resolve) => {
    dialogSlot.show(
      build((value: T) => {
        dialogSlot.clear();
        resolve(value);
      }),
    );
  });

/**
 * The app's dialogs, as the platform draws them, from anywhere: a feature
 * calls `dialogs.confirm(…)` and awaits the answer; the host mounted once at
 * the root (UL-14) draws it. Each resolves with no answer (false, null) when
 * the person cancels, taps outside or goes back.
 */
export const dialogs = {
  /** Asks before something: true when the person goes ahead. */
  confirm: (options: r<ConfirmOptions>) =>
    ask<boolean>((settle) => ({
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      actions: [
        {
          label: options.confirmLabel,
          tone: options.tone ?? "default",
          run: () => settle(true),
        },
      ],
      cancelLabel: options.cancelLabel ?? "Cancel",
      onCancel: () => settle(false),
    })),
  /** Offers a few choices: the key of the one taken, or null. */
  choose: (options: r<ChooseOptions>) =>
    ask<string | null>((settle) => ({
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      actions: options.choices.map((choice: r<DialogChoice>) => ({
        label: choice.label,
        tone: choice.tone ?? "default",
        run: () => settle(choice.key),
      })),
      cancelLabel: options.cancelLabel ?? "Cancel",
      onCancel: () => settle(null),
    })),
  /** Says what happened; resolves when the person has read it. */
  tell: (options: r<TellOptions>) =>
    ask<undefined>((settle) => ({
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      actions: [],
      cancelLabel: options.okLabel ?? "OK",
      onCancel: () => settle(undefined),
    })),
  /** Asks for a line of text: what the person typed, or null. */
  prompt: (options: r<PromptOptions>) =>
    ask<string | null>((settle) => ({
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      field: {
        label: options.field.label,
        initial: options.field.initial ?? "",
      },
      actions: [
        {
          label: options.confirmLabel,
          tone: "default",
          run: (text: string) => settle(text),
        },
      ],
      cancelLabel: options.cancelLabel ?? "Cancel",
      onCancel: () => settle(null),
    })),
};
