import { failure } from '@lushly-dev/fast-element/command.js';
import { getCommandClient } from './client';
import { describeError, type ElementResult, toElementResult } from './result';

type Step<Preview> =
  | {
      preview: (token: string, detail: Preview | undefined) => void;
      afterPreview?: () => void;
    }
  | {
      // A changed input needs its own preview before it can be confirmed.
      confirm: { token: string } | { refresh: true };
      clear: () => void;
    };

/** Run one step of a panel's preview → confirm flow, including servers that finish at once. */
export async function commandFlow<Preview = unknown>(
  panel: { busy: boolean },
  step: Step<Preview> & {
    name: string;
    input: unknown;
    success: (data: unknown) => void;
    error: (message: string) => void;
  },
): Promise<ElementResult<unknown>> {
  if (panel.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
  panel.busy = true;
  try {
    const { name, input } = step;
    const client = getCommandClient();
    const preview = () => client.run<{ confirmToken?: string; preview?: Preview }>(name, input);
    if ('preview' in step) {
      const result = toElementResult(await preview());
      if (!result.success) step.error(describeError(result));
      else if (result.data?.confirmToken)
        step.preview(result.data.confirmToken, result.data.preview);
      else step.success(result.data);
      return result;
    }

    const confirm = (token: string) => client.run(name, input, { confirmToken: token });
    async function refreshAndConfirm() {
      const fresh = await preview();
      if (!fresh.success || !fresh.data?.confirmToken) return fresh;
      return confirm(fresh.data.confirmToken);
    }
    const raw =
      'token' in step.confirm ? await confirm(step.confirm.token) : await refreshAndConfirm();
    const result = toElementResult(raw);
    step.clear();
    if (!result.success) step.error(describeError(result));
    else step.success(result.data);
    return result;
  } finally {
    panel.busy = false;
    if ('preview' in step) step.afterPreview?.();
  }
}
