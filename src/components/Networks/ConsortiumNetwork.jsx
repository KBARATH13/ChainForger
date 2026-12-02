import { Network } from 'lucide-react';
import './ConsortiumNetwork.css';

export default function ConsortiumNetwork({ formData, setFormData }) {
  const updateField = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <div className="template-customizer-box consortium-customizer-box">
      <div className="template-badge consortium-badge">
        <Network size={14} /> CONSORTIUM HYBRID CUSTOMIZER
      </div>
      <div className="config-input-group mt-4">
        <label className="config-input-label">Consensus Engine</label>
        <select className="config-input-field" value="clique" disabled>
          <option value="clique">Geth Clique PoA</option>
        </select>
      </div>

      <div className="form-two-col mt-4">
        <div className="config-input-group">
          <label className="config-input-label">Hybrid Composition Mode</label>
          <select
            className="config-input-field"
            value="isolated"
            disabled
          >
            <option value="isolated">Single isolated Clique ring</option>
          </select>
        </div>

        <div className="config-input-group">
          <label className="config-input-label">Block approval</label>
          <input
            className="config-input-field"
            value="Clique protocol signer rules"
            disabled
            readOnly
          />
          <small>Quorum is determined by the Clique protocol, not an arbitrary percentage.</small>
        </div>
      </div>

      <div className="form-two-col mt-4">
        <div className="config-input-group">
          <label className="config-input-label">Validator Signer Pool Size</label>
          <input
            type="number"
            className="config-input-field"
            value={formData.validatorSignerCount}
            onChange={(e) => updateField('validatorSignerCount', e.target.value)}
            min="1"
            max="16"
            required
          />
        </div>

        <div className="token-toggle-row">
          <label className="checkbox-container">
            <input
              type="checkbox"
              checked={false}
              disabled
            />
            <span className="checkbox-label">Cross-Module Interoperability — unavailable</span>
          </label>
        </div>
      </div>
    </div>
  );
}
