// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { IPrimusZKTLS, Attestation } from "@primuslabs/zktls-contracts/src/IPrimusZKTLS.sol";

/**
 * @title SkylineWeatherInsurance
 * @notice Verifies Primus zkTLS weather attestations on-chain for parametric payouts.
 */
contract SkylineWeatherInsurance {
    IPrimusZKTLS public immutable primus;

    event WeatherClaimVerified(
        address indexed claimant,
        address indexed recipient,
        uint64 timestamp,
        string weatherData
    );

    constructor(address primusAddress) {
        primus = IPrimusZKTLS(primusAddress);
    }

    function verifyWeatherClaim(Attestation calldata attestation) external {
        primus.verifyAttestation(attestation);
        emit WeatherClaimVerified(msg.sender, attestation.recipient, attestation.timestamp, attestation.data);
    }
}
