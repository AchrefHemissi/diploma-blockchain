// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ICertificateRegistry} from "./ICertificateRegistry.sol";

/**
 * @title CertificateRegistry
 * @notice On-chain registry of diploma hashes. A University (ISSUER_ROLE) publishes either the
 *         SHA-256 of one diploma PDF, or the Merkle root of a whole class. Anyone can check a
 *         diploma with a free, read-only call. No personal data is ever stored.
 *
 * @dev Governance (version 3):
 *        - The admin is the Ministry MultiSig (2 of 3), given at deployment. The deployer gets no
 *          role. The admin grants and removes ISSUER_ROLE but cannot issue by itself. An account
 *          can never hold both roles. The ISSUER_ROLE holder is the University MultiSig.
 *        - There is exactly one admin. Handing the admin role to another account takes two steps
 *          (begin, then accept) and a delay set at deployment (3 days in deploy.js, OpenZeppelin
 *          AccessControlDefaultAdminRules), so a mistaken or malicious handover can be cancelled.
 *        - If the issuer is compromised, the admin calls markIssuerCompromised: the role is removed,
 *          and the issuer's diplomas from a given date on read as Revoked "issuer-compromised".
 *        - Every record is kept per issuer: single diplomas, batches and revocations. One
 *          institution can never take over, block or revoke another institution's diploma.
 *
 *      Merkle convention (OpenZeppelin StandardMerkleTree, leaf type ["bytes32"]):
 *        leaf   = keccak256(bytes.concat(keccak256(abi.encode(certHash))))
 *        parent = keccak256(sorted pair)  (as in MerkleProof)
 */
contract CertificateRegistry is ICertificateRegistry, AccessControlDefaultAdminRules {
    /// @notice Role allowed to issue and revoke diplomas (granted to universities by the admin).
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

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

    /// @notice The admin and the issuer role must stay on separate accounts.
    error AdminCannotBeIssuer();

    /// @notice Reason written into the status of diplomas of a compromised issuer.
    string public constant COMPROMISED_REASON = "issuer-compromised";

    // Hashes of the only reasons a normal revocation may use.
    bytes32 private constant _CORRECTED = keccak256("corrected");
    bytes32 private constant _FRAUD = keccak256("fraud");
    bytes32 private constant _ERROR = keccak256("error");
    bytes32 private constant _WITHDRAWN = keccak256("withdrawn");

    /// @notice Block timestamp at which `issuer` issued `certHash` individually (zero if never).
    ///         Entries are never deleted.
    mapping(address issuer => mapping(bytes32 certHash => uint64 issuedAt)) public certificates;

    /// @notice Batches by id. Ids start at 1.
    mapping(uint256 batchId => Batch) public batches;

    /// @notice Number of batches issued so far, which is also the id of the last batch.
    uint256 public batchCount;

    /// @notice Revocation list of each issuer. One issuer can never write into another's list.
    mapping(address issuer => mapping(bytes32 certHash => Revocation)) public revocations;

    /// @notice Date from which the diplomas of an issuer are doubtful. Zero = never marked.
    ///         A non-zero value also blocks ISSUER_ROLE for this address for ever.
    mapping(address issuer => uint64) public compromisedSince;

    /// @notice Gives DEFAULT_ADMIN_ROLE (and only that role) to `initialAdmin`, the Ministry
    ///         MultiSig. The deployer gets no role.
    /// @param adminDelay Seconds an admin handover must wait between begin and accept.
    /// @param initialAdmin The admin (not the zero address, checked by OpenZeppelin).
    constructor(uint48 adminDelay, address initialAdmin) AccessControlDefaultAdminRules(adminDelay, initialAdmin) {}

    // --------------------------------------------------------------- Issuance

    /// @inheritdoc ICertificateRegistry
    /// @dev A hash can be issued individually by the same issuer only once, even after it is
    ///      revoked: a corrected diploma is a new PDF, so it has a new hash.
    function issue(bytes32 certHash) external onlyRole(ISSUER_ROLE) {
        if (certificates[msg.sender][certHash] != 0) revert AlreadyIssued();
        certificates[msg.sender][certHash] = uint64(block.timestamp);
        emit CertificateIssued(certHash, msg.sender);
    }

    /// @inheritdoc ICertificateRegistry
    /// @dev Ids start at 1, so id 0 is never a valid batch. `size` must be at least 1, but it is
    ///      not checked against the tree.
    function issueBatch(bytes32 merkleRoot, uint32 size) external onlyRole(ISSUER_ROLE) returns (uint256 batchId) {
        if (merkleRoot == bytes32(0)) revert EmptyRoot();
        if (size == 0) revert EmptyBatch();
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
    ///      from revoking. Records are per issuer, so the caller can only reach its own.
    function revoke(bytes32 certHash, string calldata reason) external onlyRole(ISSUER_ROLE) {
        _checkReason(reason);
        if (certificates[msg.sender][certHash] == 0) revert UnknownCertificate();
        _revoke(msg.sender, certHash, reason);
    }

    /// @inheritdoc ICertificateRegistry
    /// @dev Reverts with {UnknownCertificate} for an unknown batch id. Only the one diploma is
    ///      revoked, never the batch. Checks run in this order: unknown batch, not original
    ///      issuer, invalid proof, already revoked. The reason is checked right after the role.
    function revokeFromBatch(
        uint256 batchId,
        bytes32 certHash,
        bytes32[] calldata proof,
        string calldata reason
    ) external onlyRole(ISSUER_ROLE) {
        _checkReason(reason);
        Batch storage batch = batches[batchId];
        if (batch.merkleRoot == bytes32(0)) revert UnknownCertificate();
        if (batch.issuer != msg.sender) revert NotOriginalIssuer();
        if (!MerkleProof.verifyCalldata(proof, batch.merkleRoot, _leaf(certHash))) revert InvalidProof();
        _revoke(msg.sender, certHash, reason);
    }

    // ------------------------------------------------------ Compromised issuer

    /// @inheritdoc ICertificateRegistry
    /// @dev Role removal and date are saved in one transaction. Calling it again only corrects
    ///      the date (the role is already gone). The date is stored BEFORE the role is removed.
    function markIssuerCompromised(address issuer, uint64 since) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (since == 0 || since > block.timestamp) revert InvalidSince();
        compromisedSince[issuer] = since;
        _revokeRole(ISSUER_ROLE, issuer); // does nothing if the issuer no longer has the role
        emit IssuerCompromised(issuer, since);
    }

    // ----------------------------------------------------------- Verification

    /// @inheritdoc ICertificateRegistry
    function verify(address issuer, bytes32 certHash)
        external
        view
        returns (Status status, address issuer_, uint64 issuedAt, string memory reason)
    {
        uint64 at = certificates[issuer][certHash];
        if (at == 0) return (Status.Unknown, address(0), 0, "");
        return _status(issuer, at, certHash);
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

    /// @dev Keeps the admin and the issuer role on separate accounts, whichever is granted first.
    ///      A compromised address can never get ISSUER_ROLE again.
    function _grantRole(bytes32 role, address account) internal override returns (bool) {
        if (role == ISSUER_ROLE && compromisedSince[account] != 0) revert IssuerIsCompromised();
        if (role == ISSUER_ROLE && hasRole(DEFAULT_ADMIN_ROLE, account)) revert AdminCannotBeIssuer();
        if (role == DEFAULT_ADMIN_ROLE && hasRole(ISSUER_ROLE, account)) revert AdminCannotBeIssuer();
        return super._grantRole(role, account);
    }

    /// @dev Writes the revocation into the issuer's own list and emits the event.
    function _revoke(address issuer, bytes32 certHash, string calldata reason) private {
        Revocation storage r = revocations[issuer][certHash];
        if (r.revoked) revert AlreadyRevoked();
        r.revoked = true;
        r.reason = reason;
        emit CertificateRevoked(certHash, issuer, reason);
    }

    /// @dev Only four reasons are accepted for a normal revocation (codes, no personal data).
    function _checkReason(string calldata reason) private pure {
        bytes32 k = keccak256(bytes(reason));
        if (k != _CORRECTED && k != _FRAUD && k != _ERROR && k != _WITHDRAWN) revert InvalidReason();
    }

    /// @dev Valid or Revoked (with its reason), looking only at the given issuer's revocation list.
    ///      A revocation with its own reason always wins. Otherwise a diploma issued at or after
    ///      the issuer's compromise date is Revoked "issuer-compromised".
    function _status(address issuer, uint64 issuedAt, bytes32 certHash)
        private
        view
        returns (Status, address, uint64, string memory)
    {
        Revocation storage r = revocations[issuer][certHash];
        if (r.revoked) return (Status.Revoked, issuer, issuedAt, r.reason);
        uint64 since = compromisedSince[issuer];
        if (since != 0 && issuedAt >= since) return (Status.Revoked, issuer, issuedAt, COMPROMISED_REASON);
        return (Status.Valid, issuer, issuedAt, "");
    }

    /// @dev Leaf of the StandardMerkleTree with type ["bytes32"] (double hashing).
    function _leaf(bytes32 certHash) private pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(certHash))));
    }
}
