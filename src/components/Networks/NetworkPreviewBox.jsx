import React from 'react';
import { Terminal } from 'lucide-react';

export default function NetworkPreviewBox({ livePreview }) {
  return (
    <>
      <h3 className="config-section-title mt-6">
        <Terminal size={18} className="text-[#39ff14]" />
        Configuration preview
      </h3>
      <div className="live-preview-box">
        <div className="live-preview-header">
          <span>Network settings</span>
          <span className="live-preview-status">Updates as you configure</span>
        </div>
        <pre className="live-preview-code">{livePreview}</pre>
      </div>
    </>
  );
}
