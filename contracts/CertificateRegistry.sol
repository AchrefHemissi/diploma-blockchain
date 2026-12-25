// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ICertificateRegistry} from "./ICertificateRegistry.sol";

/**
 * @title CertificateRegistry
 * @notice On-chain registry of diploma hashes. A University (ISSUER_ROLE) publishes either the
 *         SHA-256 of one diploma PDF, or the Merkle root of a whole class. Anyone can check a
 *         diploma with a free, read-only call. No personal data is ever stored.
 *
 * @dev Governance:
 *        - The deployer (the Ministry) receives DEFAULT_ADMIN_ROLE only. It grants and removes
 *          ISSUER_ROLE but cannot issue by itself.
 *        - Only the original issuer of a diploma can revoke it, so neither the admin nor another
 *          institution can affect it. Revocations are stored per (issuer, certHash).
 *
 *      Merkle convention (OpenZeppelin StandardMerkleTree, leaf type ["bytes32"]):
 *        leaf   = keccak256(bytes.concat(keccak256(abi.encode(certHash))))
 *        parent = keccak256(sorted pair)  (as in MerkleProof)
 */
contract CertificateRegistry is ICertificateRegistry, AccessControl {
    /// @notice Role allowed to issue and revoke diplomas (granted to universities by the admin).
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    /// @notice A diploma issued individually.
    struct Certificate {
        address issuer; // zero means never issued
        uint64 issuedAt; // block timestamp
    }

    /// @notice A class issued as one Merkle root. Immutable once written.
    struct Batch {
        bytes32 merkleRoot; // zero means unknown batch id
        address issuer;
        uint64 issuedAt;
        uint32 size;
    }

    /// @notice A revocation, kept per (issuer, certHash).
    struct Revocation {
        bool revoked;
        string reason;
    }

    /// @notice Diplomas issued individually, by hash. Entries are never deleted.
    mapping(bytes32 certHash => Certificate) public certificates;

    /// @notice Batches by id. Ids start at 1.
    mapping(uint256 batchId => Batch) public batches;

    /// @notice Number of batches issued so far, which is also the id of the last batch.
    uint256 public batchCount;

    /// @notice Revocation list of each issuer. One issuer can never write into another's list.
    mapping(address issuer => mapping(bytes32 certHash => Revocation)) public revocations;

    /// @notice Gives DEFAULT_ADMIN_ROLE (and only that role) to the deployer.
    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // --------------------------------------------------------------- Issuance

    /// @inheritdoc ICertificateRegistry
    /// @dev A hash can be issued individually only once, even after it is revoked: a corrected
    ///      diploma is a new PDF, so it has a new hash.
    function issue(bytes32 certHash) external onlyRole(ISSUER_ROLE) {
        if (certificates[certHash].issuer != address(0)) revert AlreadyIssued();
        certificates[certHash] = Certificate({issuer: msg.sender, issuedAt: uint64(block.timestamp)});
        emit CertificateIssued(certHash, msg.sender);
    }

    /// @inheritdoc ICertificateRegistry
    /// @dev Ids start at 1, so id 0 is never a valid batch. `size` is informative only: it is
    ///      stored and emitted but not checked against the tree.
    function issueBatch(bytes32 merkleRoot, uint32 size) external onlyRole(ISSUER_ROLE) returns (uint256 batchId) {
        if (merkleRoot == bytes32(0)) revert EmptyRoot();
        batchId = ++batchCount;
        batches[batchId] = Batch({
            merkleRoot: merkleRoot,
            issuer: msg.sender,
            issuedAt: uint64(block.timestamp),
            size: size
        });
        emit BatchIssued(batchId, merkleRoot, size, msg.sender);
    }

    // ------------------------------------------------------------- Revocation

    /// @inheritdoc ICertificateRegistry
    /// @dev The caller must still hold ISSUER_ROLE, so the admin can stop a stolen issuer key
    ///      from revoking. Checks run in this order: unknown, not original issuer, already revoked.
    function revoke(bytes32 certHash, string calldata reason) external onlyRole(ISSUER_ROLE) {
        address issuer = certificates[certHash].issuer;
        if (issuer == address(0)) revert UnknownCertificate();
        if (issuer != msg.sender) revert NotOriginalIssuer();
        _revoke(msg.sender, certHash, reason);
    }

    /// @inheritdoc ICertificateRegistry
    /// @dev Reverts with {UnknownCertificate} for an unknown batch id. Only the one diploma is
    ///      revoked, never the batch. Checks run in this order: unknown batch, not original
    ///      issuer, invalid proof, already revoked.
    function revokeFromBatch(
        uint256 batchId,
        bytes32 certHash,
        bytes32[] calldata proof,
        string calldata reason
    ) external onlyRole(ISSUER_ROLE) {
        Batch storage batch = batches[batchId];
        if (batch.merkleRoot == bytes32(0)) revert UnknownCertificate();
        if (batch.issuer != msg.sender) revert NotOriginalIssuer();
        if (!MerkleProof.verifyCalldata(proof, batch.merkleRoot, _leaf(certHash))) revert InvalidProof();
        _revoke(msg.sender, certHash, reason);
    }

    // ----------------------------------------------------------- Verification

    /// @inheritdoc ICertificateRegistry
    function verify(bytes32 certHash)
        external
        view
        returns (Status status, address issuer, uint64 issuedAt, string memory reason)
    {
        Certificate storage cert = certificates[certHash];
        if (cert.issuer == address(0)) return (Status.Unknown, address(0), 0, "");
        return _status(cert.issuer, cert.issuedAt, certHash);
    }

    /// @inheritdoc ICertificateRegistry
    /// @dev Returns Unknown (with zero fields) for an unknown batch id or a wrong proof.
    function verifyBatch(uint256 batchId, bytes32 certHash, bytes32[] calldata proof)
        external
        view
        returns (Status status, address issuer, uint64 issuedAt, string memory reason)
    {
        Batch storage batch = batches[batchId];
        if (batch.merkleRoot == bytes32(0) || !MerkleProof.verifyCalldata(proof, batch.merkleRoot, _leaf(certHash))) {
            return (Status.Unknown, address(0), 0, "");
        }
        return _status(batch.issuer, batch.issuedAt, certHash);
    }

    // ---------------------------------------------------------------- Internal

    /// @dev Writes the revocation into the issuer's own list and emits the event.
    function _revoke(address issuer, bytes32 certHash, string calldata reason) private {
        Revocation storage r = revocations[issuer][certHash];
        if (r.revoked) revert AlreadyRevoked();
        r.revoked = true;
        r.reason = reason;
        emit CertificateRevoked(certHash, issuer, reason);
    }

    /// @dev Valid or Revoked (with its reason), looking only at the given issuer's revocation list.
    function _status(address issuer, uint64 issuedAt, bytes32 certHash)
        private
        view
        returns (Status, address, uint64, string memory)
    {
        Revocation storage r = revocations[issuer][certHash];
        if (r.revoked) return (Status.Revoked, issuer, issuedAt, r.reason);
        return (Status.Valid, issuer, issuedAt, "");
    }

    /// @dev Leaf of the StandardMerkleTree with type ["bytes32"] (double hashing).
    function _leaf(bytes32 certHash) private pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(certHash))));
    }
}
