import { DEFAULT_SYNTH_PARAMS } from './types.js';

export const INITIAL_STATE = Object.freeze({
  phase: 'idle',
  playback: 'stopped',
  activePatchId: 'wood',
  activeSampleId: 'bzzz-pew',
  params: Object.freeze({ ...DEFAULT_SYNTH_PARAMS }),
  take: null,
  curves: null,
  renderedBuffer: null,
  wavBytes: null,
  renderTimeMs: 0,
  errorMessage: null,
});

function hasPreservedWork(state) {
  return Boolean(state.take && state.curves && state.renderedBuffer && state.wavBytes);
}

export function reduceState(state, action) {
  if (!action || typeof action.type !== 'string') {
    return state;
  }

  switch (action.type) {
    case 'RECORD_START':
      return {
        ...state,
        phase: 'recording',
        playback: 'stopped',
        errorMessage: null,
      };

    case 'PROCESS_START':
      return {
        ...state,
        phase: 'processing',
        playback: 'stopped',
        errorMessage: null,
        activeSampleId:
          action.activeSampleId !== undefined ? action.activeSampleId : state.activeSampleId,
        activePatchId:
          action.activePatchId !== undefined ? action.activePatchId : state.activePatchId,
      };

    case 'PROCESS_SUCCESS':
      return {
        ...state,
        phase: 'ready',
        errorMessage: null,
        take: action.take !== undefined ? action.take : state.take,
        curves: action.curves !== undefined ? action.curves : state.curves,
        renderedBuffer:
          action.renderedBuffer !== undefined ? action.renderedBuffer : state.renderedBuffer,
        wavBytes: action.wavBytes !== undefined ? action.wavBytes : state.wavBytes,
        renderTimeMs:
          action.renderTimeMs !== undefined ? action.renderTimeMs : state.renderTimeMs,
        activeSampleId:
          action.activeSampleId !== undefined ? action.activeSampleId : state.activeSampleId,
        activePatchId:
          action.activePatchId !== undefined ? action.activePatchId : state.activePatchId,
      };

    case 'SELECT_PATCH':
      return {
        ...state,
        activePatchId: action.patchId,
        errorMessage: null,
      };

    case 'SELECT_SAMPLE':
      return {
        ...state,
        activeSampleId: action.sampleId,
        playback: 'stopped',
        errorMessage: null,
      };

    case 'UPDATE_PARAMS':
      return {
        ...state,
        params: Object.freeze({
          ...state.params,
          ...action.params,
        }),
      };

    case 'SET_PLAYBACK':
      return {
        ...state,
        playback: action.playback,
      };

    case 'STOP_PLAYBACK':
      return {
        ...state,
        playback: 'stopped',
      };

    case 'ERROR': {
      const preserved = hasPreservedWork(state);
      return {
        ...state,
        phase: preserved ? 'ready' : 'error',
        playback: 'stopped',
        errorMessage: action.message || 'An unexpected error occurred.',
      };
    }

    case 'DISMISS_ERROR':
      return {
        ...state,
        phase: state.phase === 'error' ? (hasPreservedWork(state) ? 'ready' : 'idle') : state.phase,
        errorMessage: null,
      };

    default:
      return state;
  }
}
