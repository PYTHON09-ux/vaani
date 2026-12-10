import { configureStore } from '@reduxjs/toolkit';
import auth from '../features/auth/authSlice.js';
import chat from '../features/chat/chatSlice.js';

export const store = configureStore({ reducer: { auth, chat } });
