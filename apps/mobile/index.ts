// Must come first: gives @noble a secure random source on Hermes.
import './src/polyfills';
import { registerRootComponent } from 'expo';

// Defines the background upload task at startup, as expo-task-manager requires.
import './src/services/sync';
import App from './App';

registerRootComponent(App);
