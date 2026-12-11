import React from 'react';
import GestureTree from './components/GestureTree';

const App: React.FC = () => {
  return (
    <div className="app-viewport relative w-full bg-black text-white overflow-hidden touch-none">
      <GestureTree />
    </div>
  );
};

export default App;
