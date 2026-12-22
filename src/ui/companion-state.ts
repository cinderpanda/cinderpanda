// What the companion does is read from the real task. It never acts on a timer or a guess.
import { m } from './i18n/mark.ts';
import { isFinal, type Step, type Task } from '../shared/types.ts';

export type Pose = 'idle' | 'thinking' | 'searching' | 'reading' | 'coding' | 'executing' | 'writing' | 'waiting' | 'completed' | 'error';

export function poseFor(task: Task | undefined, draft = ''): Pose {
  if (!task || isFinal(task.state)) return 'idle'; // the short "completed" and "error" moments are added on the change itself
  switch (task.state) {
    case 'WAITING_RELAY': case 'AWAITING_APPROVAL': return 'waiting';
    case 'EXECUTING_TOOL': return task.steps.findLast((s: Step) => s.status === 'running')?.doing ?? 'executing';
    case 'FINALIZING': return 'writing';
    default:
      // With thinking switched off, the model is only getting ready to write.
      if (!draft.trim()) return task.depth === 'none' ? 'reading' : 'thinking';
      return (draft.match(/^\s*```/gm)?.length ?? 0) % 2 ? 'coding' : 'writing'; // inside an unfinished code block
  }
}

// Plain words for screen readers and the tooltip.
export const POSE_TEXT: Record<Pose, string> = {
  idle: m('Cinderpanda is relaxing'), thinking: m('Cinderpanda is thinking'), searching: m('Cinderpanda is searching'), reading: m('Cinderpanda is reading'), coding: m('Cinderpanda is writing code'),
  executing: m('Cinderpanda is running something'), writing: m('Cinderpanda is writing'), waiting: m('Cinderpanda is waiting for you'), completed: m('Cinderpanda is done'), error: m('Something went wrong'),
};
