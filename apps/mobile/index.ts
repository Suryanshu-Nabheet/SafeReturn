import { registerRootComponent } from 'expo';
// Must be imported at top-level so TaskManager registers background location tasks on headless wakeups
import './src/services/tracking';
import App from './App';

registerRootComponent(App);
