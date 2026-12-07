import React from 'react';
import GestureTree from './components/GestureTree';

const App: React.FC = () => {
  return (
    // 100dvh follows the mobile browser's collapsing address bar; touch-none
    // keeps gestures on the page from scrolling or zooming the document.
    <div className="relative w-full h-[100dvh] bg-black text-white overflow-hidden touch-none">
      <GestureTree />
    </div>
  );
};

export default App;
