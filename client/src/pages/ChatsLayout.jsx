import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { Outlet, useMatch } from 'react-router-dom';
import ConversationList from '../components/chat/ConversationList.jsx';
import { loadConversations } from '../features/chat/chatSlice.js';

export default function ChatsLayout() {
  const dispatch = useDispatch();
  const inChat = !!useMatch('/app/c/:id');
  useEffect(() => { dispatch(loadConversations()); }, [dispatch]);
  return (
    <div className="flex h-full">
      <section aria-label="Conversations" className={`${inChat ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-line bg-surface md:w-80 lg:w-96`}>
        <ConversationList />
      </section>
      <div className={`${inChat ? 'flex' : 'hidden md:flex'} min-w-0 flex-1`}><Outlet /></div>
    </div>
  );
}
