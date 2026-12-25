// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title ICertificateRegistry
 * @notice Interface of the diploma registry. Only hashes are stored: the SHA-256
 *         of a diploma PDF, or the Merkle root of a whole class.
 *
 * @dev Version 2 (security review): single diplomas are stored per (issuer, certHash), so an
 *      issuer can never take over or block another issuer's hash ("hash squatting").
 *      `verify` therefore takes the issuer, which the verifier app gets from its list of known
 *      issuers or from the JSON proof. Also new: {EmptyBatch}.
 *
 * @dev Merkle convention (must match @openzeppelin/merkle-tree StandardMerkleTree with
 *      leaf type ["bytes32"]):
 *        leaf = keccak256(bytes.concat(keccak256(abi.encode(certHash))))
 *      Inner nodes use sorted-pair hashing, as in OpenZeppelin `MerkleProof`:
 *        parent = keccak256(min(a, b) ++ max(a, b))
 *      Proofs are verified with `MerkleProof.verify(proof, merkleRoot, leaf)`.
 */
interface ICertificateRegistry {
    /// @notice Lifecycle status of a certificate.
    enum Status {
        Unknown, // never issued (by this issuer), or the proof does not match
        Valid, // issued and not revoked
        Revoked // issued then revoked
    }

    // ------------------------------------------------------------------ Events

    /// @notice Emitted when a single certificate hash is issued.
    /// @param certHash SHA-256 of the diploma PDF.
    /// @param issuer Account that issued it.
    event CertificateIssued(bytes32 indexed certHash, address indexed issuer);

    /// @notice Emitted when a batch (class) is issued as a Merkle root.
    /// @param batchId Identifier assigned to the batch.
    /// @param merkleRoot Root of the batch tree.
    /// @param size Number of leaves in the tree.
    /// @param issuer Account that issued the batch.
    event BatchIssued(uint256 indexed batchId, bytes32 merkleRoot, uint32 size, address indexed issuer);

    /// @notice Emitted when a certificate is revoked.
    /// @param certHash The revoked certificate hash.
    /// @param revokedBy The original issuer who revoked it.
    /// @param reason Human-readable reason.
    event CertificateRevoked(bytes32 indexed certHash, address indexed revokedBy, string reason);

    // ------------------------------------------------------------------ Errors

    /// @notice The caller already issued this hash individually.
    error AlreadyIssued();
    /// @notice The Merkle root is zero.
    error EmptyRoot();
    /// @notice The batch size is zero.
    error EmptyBatch();
    /// @notice The certificate was never issued by the caller, or the batch id does not exist.
    error UnknownCertificate();
    /// @notice The certificate is already revoked.
    error AlreadyRevoked();
    /// @notice The caller is not the original issuer of the batch.
    error NotOriginalIssuer();
    /// @notice The Merkle proof does not match the batch root.
    error InvalidProof();

    // --------------------------------------------------------------- Issuance

    /// @notice Issue a single certificate. Restricted to ISSUER_ROLE.
    /// @dev Reverts with {AlreadyIssued} if the caller already issued this hash, even if it was revoked.
    ///      Another issuer issuing the same hash has no effect on the caller's record.
    /// @param certHash SHA-256 of the diploma PDF.
    function issue(bytes32 certHash) external;

    /// @notice Issue a whole class as one Merkle root. Restricted to ISSUER_ROLE. Batches are immutable.
    /// @dev Reverts with {EmptyRoot} if `merkleRoot` is zero and {EmptyBatch} if `size` is zero.
    ///      Leaves follow the convention in the contract-level NatSpec.
    /// @param merkleRoot Root of the StandardMerkleTree of the class.
    /// @param size Number of diplomas in the batch.
    /// @return batchId Identifier of the new batch.
    function issueBatch(bytes32 merkleRoot, uint32 size) external returns (uint256 batchId);

    // ------------------------------------------------------------- Revocation

    /// @notice Revoke a certificate the caller issued individually. Only the original issuer may call.
    /// @dev Reverts with {UnknownCertificate} if the caller never issued it (records are per issuer,
    ///      so another issuer's certificate is simply unknown to the caller), or {AlreadyRevoked}.
    /// @param certHash The certificate hash to revoke.
    /// @param reason Reason, stored and emitted.
    function revoke(bytes32 certHash, string calldata reason) external;

    /// @notice Revoke one diploma of a batch. Only the batch's original issuer may call.
    /// @dev Reverts with {InvalidProof}, {AlreadyRevoked}, {NotOriginalIssuer} or {UnknownCertificate}.
    /// @param batchId Batch containing the diploma.
    /// @param certHash The diploma hash to revoke.
    /// @param proof Merkle proof of `certHash` in the batch (sorted-pair, see contract-level NatSpec).
    /// @param reason Reason, stored and emitted.
    function revokeFromBatch(
        uint256 batchId,
        bytes32 certHash,
        bytes32[] calldata proof,
        string calldata reason
    ) external;

    // ----------------------------------------------------------- Verification

    /// @notice Check a certificate issued individually by `issuer`. Read-only: no gas, no transaction.
    /// @param issuer The institution that claims to have issued it (from the list of known issuers).
    /// @param certHash SHA-256 of the diploma PDF.
    /// @return status Unknown, Valid or Revoked.
    /// @return issuer_ Same as `issuer` (zero if Unknown).
    /// @return issuedAt Block timestamp of issuance (zero if Unknown).
    /// @return reason Revocation reason (empty unless Revoked).
    function verify(address issuer, bytes32 certHash)
        external
        view
        returns (Status status, address issuer_, uint64 issuedAt, string memory reason);

    /// @notice Check a diploma that belongs to a batch. The root is read from the contract, never from the caller.
    /// @param batchId Batch to check against.
    /// @param certHash SHA-256 of the diploma PDF.
    /// @param proof Merkle proof of `certHash` (sorted-pair, see contract-level NatSpec).
    /// @return status Unknown (bad proof), Valid or Revoked.
    /// @return issuer Issuer of the batch (zero if Unknown).
    /// @return issuedAt Block timestamp of the batch (zero if Unknown).
    /// @return reason Revocation reason (empty unless Revoked).
    function verifyBatch(uint256 batchId, bytes32 certHash, bytes32[] calldata proof)
        external
        view
        returns (Status status, address issuer, uint64 issuedAt, string memory reason);
}
