import { useSyncExternalStore } from 'react';
import { callManager } from './callManager.js';

export const useCall = () => useSyncExternalStore(callManager.subscribe, callManager.getState, callManager.getState);
