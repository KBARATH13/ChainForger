import React from 'react';
import { Server } from 'lucide-react';

export function NetworkNameInput({
  formData,
  setFormData,
  isIdCustomized,
  createNetworkId
}) {
  return (
    <div className="network-name-field">
      <label className="config-input-label" htmlFor="network-name">
        What would you like to call your network?
      </label>
      <input
        id="network-name"
        type="text"
        className="config-input-field"
        placeholder="For example, My First Network"
        value={formData.networkName || formData.networkId}
        onChange={(e) => {
          const val = e.target.value;
          setFormData((prev) => ({
            ...prev,
            networkName: val,
            networkId: isIdCustomized ? prev.networkId : createNetworkId(val)
          }));
        }}
        maxLength={80}
        required={!formData.networkId}
      />
      <span className="network-name-hint">
        We’ll turn it into a simple network ID for your dashboard, like my-first-network.
      </span>
    </div>
  );
}

export function ConnectionSettings({
  formData,
  setFormData,
  setIsIdCustomized,
  createNetworkId
}) {
  return (
    <>
      <h3 className="config-section-title">
        <Server className="text-[#39ff14]" size={18} />
        Network connection settings
      </h3>

      <div className="form-three-col">
        <div className="config-input-group">
          <label className="config-input-label" htmlFor="internal-network-id">
            Internal network ID
          </label>
          <input
            id="internal-network-id"
            type="text"
            className="config-input-field"
            placeholder="e.g. my-network-01"
            value={formData.networkId}
            onChange={(e) => {
              setIsIdCustomized(true);
              setFormData((prev) => ({
                ...prev,
                networkId: createNetworkId(e.target.value)
              }));
            }}
            required={!formData.networkName}
          />
        </div>

        <div className="config-input-group">
          <label className="config-input-label" htmlFor="network-chain-id">
            Chain ID
          </label>
          <input
            id="network-chain-id"
            type="number"
            className="config-input-field"
            value={formData.chainId}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, chainId: e.target.value }))
            }
            min="1"
            required
          />
        </div>

        <div className="config-input-group">
          <label className="config-input-label" htmlFor="network-rpc-port">
            RPC port
          </label>
          <input
            id="network-rpc-port"
            type="number"
            className="config-input-field"
            value={formData.port}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, port: e.target.value }))
            }
            min="1"
            max="65535"
            required
          />
        </div>
      </div>
    </>
  );
}
