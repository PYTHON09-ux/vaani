import { useEffect, useRef } from 'react';
import { useCall } from '../../features/calls/useCall.js';
import { playCue, startRingtone } from '../../features/calls/sounds.js';
import { FloatingCall, FullCall, IncomingCall } from './CallScreens.jsx';
import { useStream } from './CallParts.jsx';

// Ring/ringback while the call is being set up, plus short cues when it connects or ends.
function useCallSounds(c) {
  const { phase, error } = c;
  useEffect(() => {
    if (phase === 'incoming') return startRingtone('incoming');
    if (phase === 'outgoing') return startRingtone('outgoing'); // the caller's "pre-connect" ringback
    return undefined;
  }, [phase]);
  const prev = useRef('idle');
  useEffect(() => {
    if (phase === 'active' && prev.current === 'connecting') playCue('connected');
    if (phase === 'ended' && prev.current !== 'ended' && prev.current !== 'idle' && !error) playCue('ended');
    prev.current = phase;
  }, [phase, error]);
}

// The call's audio lives in one always-mounted element, so minimising/expanding (which swaps the visual layout)
// never interrupts or restarts the sound. Video elements are muted and purely visual.
function RemoteAudio({ stream, outputId }) {
  const ref = useRef(null);
  useStream(ref, stream);
  useEffect(() => { if (outputId && ref.current?.setSinkId) ref.current.setSinkId(outputId).catch(() => {}); }, [outputId, stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export default function CallOverlay() {
  const c = useCall();
  useCallSounds(c);
  if (c.phase === 'idle') return null;
  return (
    <>
      <RemoteAudio stream={c.remoteStream} outputId={c.outputId} />
      {c.phase === 'incoming' ? <IncomingCall c={c} /> : c.minimized ? <FloatingCall c={c} /> : <FullCall c={c} />}
    </>
  );
}
