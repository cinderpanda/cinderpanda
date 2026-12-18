// What the companion does is read from the real task. It never acts on a timer or a guess.
import { isFinal, type Step, type Task } from '../shared/types.ts';

export type Pose = 'idle' | 'thinking' | 'searching' | 'reading' | 'coding' | 'executing' | 'writing' | 'waiting' | 'completed' | 'error';

export function poseFor(task: Task | undefined, draft = ''): Pose {
  if (!task || isFinal(task.state)) return 'idle'; // the short "completed" and "error" moments are added on the change itself
  switch (task.state) {
    case 'WAITING_RELAY': case 'AWAITING_APPROVAL': return 'waiting';
    case 'EXECUTING_TOOL': return task.steps.findLast((s: Step) => s.status === 'running')?.doing ?? 'executing';
    case 'FINALIZING': return 'writing';
    default:
      if (!draft.trim()) return 'thinking';
      return (draft.match(/^\s*```/gm)?.length ?? 0) % 2 ? 'coding' : 'writing'; // inside an unfinished code block
  }
}

// Plain words for screen readers and the tooltip.
export const POSE_TEXT: Record<Pose, string> = {
  idle: 'Ember is relaxing', thinking: 'Ember is thinking', searching: 'Ember is searching', reading: 'Ember is reading', coding: 'Ember is writing code',
  executing: 'Ember is running something', writing: 'Ember is writing', waiting: 'Ember is waiting for you', completed: 'Ember is done', error: 'Something went wrong',
};
