import type { RawTransaction, SignatureInfo } from "@/lib/solana-rpc.server";

export const TARGET_WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

export const TX1_SIGNATURE = "22nq7RFzQhTpCk9UpWPE3FnRw1fuM5PWyqCibv9TrkEgf9nQ7skFCd8L9QVhRWBiKjWsV3xS2tnqwWfj8FaLUNzV";
export const TX2_SIGNATURE = "4nyBCZp6jTEzpcbhT2ZZF5hNPN2EXW3jpA6yxQ33ZH7rKbJEUd4DPN4hDTDCNAf43VfryNgrzwPBvt7bT3t1sxK3";
export const TX3_SIGNATURE = "x5xwttHpgyYyRNDPj8K7sdcNvQVNGVXXRNaA876pCY5PBetMppwXYoppXwMsYD5JH5Jazds53zg4ros4mtf2G5a";

export const tx1Fixture: RawTransaction = {
  "slot": 467122382,
  "transaction": {
    "signatures": [
      "22nq7RFzQhTpCk9UpWPE3FnRw1fuM5PWyqCibv9TrkEgf9nQ7skFCd8L9QVhRWBiKjWsV3xS2tnqwWfj8FaLUNzV"
    ],
    "message": {
      "accountKeys": [
        {
          "pubkey": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
          "writable": true,
          "signer": true,
          "source": "transaction"
        },
        {
          "pubkey": "SpagSJmnh8E9cGT5Y431xPPaS2c1xLREGGCWN9yDeUf",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "ste11JV3MLMM7x7EJUM2sXcJC1H7F4jBLnP9a9PG8PH",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3BoUrTE1dsnyb3svX4AMJJqLsGtSenH8CjwfgvhxTQ5S",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9ffLTLnAY7izsnd3vdWMUpjNmoEhNgTnBgKRiNvZzQkH",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9jGTaS6Wx1Lc4XzoMScYhCz14wFpaTRVarxeDBPjKeHp",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "AEAuUw8GDzLDersmZxvAtVTGqKYCpyu3DmWqvXRxCzg6",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BFe3UWupGMXZ1nN4PQdPAeXbztiVWadSv5KfftSBAaTr",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BFpha1jLpWs42S9n4iazQfSNrq59aLqkgYj7BLPHrVmV",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "H8F9sw2vbV8cRvke3PdFckvPHgs8pAvnHsuhzhXfe128",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "11111111111111111111111111111111",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Dih4jRToXGp9tHfunhHJ3oKoH5iqsVQFg6UUsKRe4AQ",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "SysvarC1ock11111111111111111111111111111111",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "VJSDW6S74YXR4rRR9P4xwhMvLZJQMhrUb8XMFirUsy1",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3BLjRcxWGtR7WRshJ3hL25U3RjWr5Ud98wMcczQqk4Ei",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3QLoc6HrdcduaT5UkKeEanLn14m6wmhpNjFVzqhBT7fi",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4BdKaxN8G6ka4GYtQQWk4G4dZRUTX2vQH9GcXdBREFUk",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4jMHbkndXMYo5b4yfsyiUe8QfnsKbVLTHxKRfLhwG6i3",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "57nfK3VMFY1zEsXmFRphgPpjaPhnLu8xZfWA1ZTqdCAb",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5F8pRSYe8M2m44K8RXaoduAszmcQPF98m9uCUK1xpyWu",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6DQAGJT7VZPVBsuG4kn3AvpyHCEi7B2RFFvMZdbqQqqP",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6sPzUoyrXftVnNPSPty4dyWLk38h158WQHTLKRpP4Y6G",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9q5ffPQQVUfi5eSrFojovCMzKXMRAQ9N6228sZBdKt1o",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BAr5csYtpWoNpwhUjixX7ZPHXkUciFZzjBp9uNxZXJPh",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Bi4rd5FH5bYEN8scZ7wevxNZyNmKHdaBcvewdPFxYdLt",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CkPFGv2Wv1vwdWjtXioEgb8jhZQfs3eVZez3QCetu7xD",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "DVMkhiQe1D8yenuEgsW44NjRn9LfVQjGEpZcez5x7Mff",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "DY9HXmhHSnMZ88tsuLPxFHzdyYqEPa9xR5Waxyj7rvz9",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Dfjfb8gMyP9VLuYb7dso1nsQQm8rA9iZ8aGjH3BCNqT2",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "EnFctV4xhRicypv7xpxkPwH7HrCvz3Mk4ubTMXsC1ah4",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "FAicXNV5FVqtfbpn4Zccs71XcfGeyxBSGbqLDyDJZjke",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GijFWw4oNyh9ko3FaZforNsi3jk6wDovARpkKahPD4o5",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GnUr1mWzkWvSUkRPTc4ikwzuf8L5AENSuqngLPwczezz",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GpLU65317hUBK3YCfD4R825VFL7zodokEdBgWLTcysDH",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HHzdJoqfrxCjgJ4xMmFfKNohWsvHMM2oha7edp8NBSG9",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HSeCG7T2KCTuVAARGXZuxBNZg6pas1EdJdjn7Xyy1ENB",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HmEq4iSBBTJ6WErhCPiL38zMepfBmz1ZuxC8TXDsjTb4",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
          "writable": false,
          "signer": false,
          "source": "transaction"
        }
      ],
      "recentBlockhash": "9gcHXnGvRbGmfzCxEq1YiEwUgGffnVMLcPd7YyZRhW3X",
      "instructions": [
        {
          "programId": "BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf",
          "accounts": [
            "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
            "9ffLTLnAY7izsnd3vdWMUpjNmoEhNgTnBgKRiNvZzQkH",
            "3QLoc6HrdcduaT5UkKeEanLn14m6wmhpNjFVzqhBT7fi",
            "Bi4rd5FH5bYEN8scZ7wevxNZyNmKHdaBcvewdPFxYdLt",
            "Dih4jRToXGp9tHfunhHJ3oKoH5iqsVQFg6UUsKRe4AQ",
            "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
            "HHzdJoqfrxCjgJ4xMmFfKNohWsvHMM2oha7edp8NBSG9",
            "6DQAGJT7VZPVBsuG4kn3AvpyHCEi7B2RFFvMZdbqQqqP",
            "GnUr1mWzkWvSUkRPTc4ikwzuf8L5AENSuqngLPwczezz",
            "CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o",
            "4jMHbkndXMYo5b4yfsyiUe8QfnsKbVLTHxKRfLhwG6i3",
            "4BdKaxN8G6ka4GYtQQWk4G4dZRUTX2vQH9GcXdBREFUk",
            "9q5ffPQQVUfi5eSrFojovCMzKXMRAQ9N6228sZBdKt1o",
            "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT",
            "GpLU65317hUBK3YCfD4R825VFL7zodokEdBgWLTcysDH",
            "FAicXNV5FVqtfbpn4Zccs71XcfGeyxBSGbqLDyDJZjke",
            "5F8pRSYe8M2m44K8RXaoduAszmcQPF98m9uCUK1xpyWu",
            "CkPFGv2Wv1vwdWjtXioEgb8jhZQfs3eVZez3QCetu7xD",
            "Dfjfb8gMyP9VLuYb7dso1nsQQm8rA9iZ8aGjH3BCNqT2",
            "VJSDW6S74YXR4rRR9P4xwhMvLZJQMhrUb8XMFirUsy1",
            "HmEq4iSBBTJ6WErhCPiL38zMepfBmz1ZuxC8TXDsjTb4",
            "GijFWw4oNyh9ko3FaZforNsi3jk6wDovARpkKahPD4o5",
            "6sPzUoyrXftVnNPSPty4dyWLk38h158WQHTLKRpP4Y6G",
            "HSeCG7T2KCTuVAARGXZuxBNZg6pas1EdJdjn7Xyy1ENB",
            "EnFctV4xhRicypv7xpxkPwH7HrCvz3Mk4ubTMXsC1ah4",
            "3BLjRcxWGtR7WRshJ3hL25U3RjWr5Ud98wMcczQqk4Ei",
            "DY9HXmhHSnMZ88tsuLPxFHzdyYqEPa9xR5Waxyj7rvz9",
            "DVMkhiQe1D8yenuEgsW44NjRn9LfVQjGEpZcez5x7Mff",
            "57nfK3VMFY1zEsXmFRphgPpjaPhnLu8xZfWA1ZTqdCAb",
            "BAr5csYtpWoNpwhUjixX7ZPHXkUciFZzjBp9uNxZXJPh",
            "SysvarC1ock11111111111111111111111111111111"
          ],
          "data": "Bd9k1xC3RUpBQufoBpHXY5XSPbp2Uf6qW6mhfKRMty3R1WqTpdMQV89FE2nAZaNCY2QCT6q71wcWFS1PHpgRWi2bdnnApasUcbh",
          "stackHeight": 1
        },
        {
          "programId": "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
          "accounts": [
            "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
            "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
            "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
            "BFpha1jLpWs42S9n4iazQfSNrq59aLqkgYj7BLPHrVmV",
            "AEAuUw8GDzLDersmZxvAtVTGqKYCpyu3DmWqvXRxCzg6",
            "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
            "BFe3UWupGMXZ1nN4PQdPAeXbztiVWadSv5KfftSBAaTr",
            "H8F9sw2vbV8cRvke3PdFckvPHgs8pAvnHsuhzhXfe128",
            "3BoUrTE1dsnyb3svX4AMJJqLsGtSenH8CjwfgvhxTQ5S",
            "8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt",
            "9jGTaS6Wx1Lc4XzoMScYhCz14wFpaTRVarxeDBPjKeHp",
            "11111111111111111111111111111111",
            "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1",
            "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"
          ],
          "data": "2ZvbPRgUdew9uGtHok22ygdF66cFNmQrL7Z",
          "stackHeight": 1
        },
        {
          "programId": "BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf",
          "accounts": [
            "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
            "9ffLTLnAY7izsnd3vdWMUpjNmoEhNgTnBgKRiNvZzQkH"
          ],
          "data": "3tkwhitP57Td",
          "stackHeight": 1
        },
        {
          "program": "system",
          "programId": "11111111111111111111111111111111",
          "parsed": {
            "type": "transfer",
            "info": {
              "destination": "SpagSJmnh8E9cGT5Y431xPPaS2c1xLREGGCWN9yDeUf",
              "lamports": 2010101,
              "source": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ"
            }
          },
          "stackHeight": 1
        },
        {
          "program": "system",
          "programId": "11111111111111111111111111111111",
          "parsed": {
            "type": "transfer",
            "info": {
              "destination": "ste11JV3MLMM7x7EJUM2sXcJC1H7F4jBLnP9a9PG8PH",
              "lamports": 2010101,
              "source": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ"
            }
          },
          "stackHeight": 1
        }
      ],
      "transactionConfig": {
        "priorityFee": 923,
        "computeUnitLimit": 78668,
        "loadedAccountsDataSizeLimit": 67108864,
        "heapSize": null
      }
    }
  },
  "meta": {
    "err": {
      "InstructionError": [
        0,
        {
          "Custom": 7
        }
      ]
    },
    "status": {
      "Err": {
        "InstructionError": [
          0,
          {
            "Custom": 7
          }
        ]
      }
    },
    "fee": 5923,
    "preBalances": [
      7054871894,
      294706979511,
      16478702400,
      1346200,
      1493520,
      655320,
      1944231,
      1559560,
      1513840,
      1513840,
      1559560,
      1,
      9910912471,
      0,
      1169280,
      70228638,
      111165408405,
      647086478,
      490001983573,
      35570358450,
      0,
      611729445627,
      0,
      543311312760,
      4089842911,
      0,
      0,
      3157425671918,
      0,
      37292293,
      0,
      42897974573,
      1038612,
      171384089353,
      168261611,
      103744196238,
      1066959199735,
      718944358726,
      0,
      0,
      0,
      138625828167,
      96274055887,
      0,
      0,
      0,
      138598857743,
      0,
      2783840
    ],
    "postBalances": [
      7054865971,
      294706979511,
      16478702400,
      1346200,
      1493520,
      655320,
      1944231,
      1559560,
      1513840,
      1513840,
      1559560,
      1,
      9910912471,
      0,
      1169280,
      70228638,
      111165408405,
      647086478,
      490001983573,
      35570358450,
      0,
      611729445627,
      0,
      543311312760,
      4089842911,
      0,
      0,
      3157425671918,
      0,
      37292293,
      0,
      42897974573,
      1038612,
      171384089353,
      168261611,
      103744196238,
      1066959199735,
      718944358726,
      0,
      0,
      0,
      138625828167,
      96274055887,
      0,
      0,
      0,
      138598857743,
      0,
      2783840
    ],
    "innerInstructions": [],
    "logMessages": [
      "Program BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf invoke [1]",
      "Program BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf consumed 1039 of 78668 compute units",
      "Program BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf failed: custom program error: 0x7"
    ],
    "preTokenBalances": [
      {
        "accountIndex": 6,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 0.0024908,
          "decimals": 8,
          "amount": "249080",
          "uiAmountString": "0.0024908"
        },
        "owner": "A7hAgCzFw14fejgCp387JUJRMNyz4j89JKnhtKU8piqW",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 7,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 5.69437982,
          "decimals": 8,
          "amount": "569437982",
          "uiAmountString": "5.69437982"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 8,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 9,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": 606067796.840639,
          "decimals": 6,
          "amount": "606067796840639",
          "uiAmountString": "606067796.840639"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 10,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 2.63495013,
          "decimals": 8,
          "amount": "263495013",
          "uiAmountString": "2.63495013"
        },
        "owner": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      }
    ],
    "postTokenBalances": [
      {
        "accountIndex": 6,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 0.0024908,
          "decimals": 8,
          "amount": "249080",
          "uiAmountString": "0.0024908"
        },
        "owner": "A7hAgCzFw14fejgCp387JUJRMNyz4j89JKnhtKU8piqW",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 7,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 5.69437982,
          "decimals": 8,
          "amount": "569437982",
          "uiAmountString": "5.69437982"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 8,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 9,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": 606067796.840639,
          "decimals": 6,
          "amount": "606067796840639",
          "uiAmountString": "606067796.840639"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 10,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 2.63495013,
          "decimals": 8,
          "amount": "263495013",
          "uiAmountString": "2.63495013"
        },
        "owner": "3zNWpeRBZY7c5eS5fYboheQP5juPqD525qixxbjiVhEQ",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      }
    ],
    "rewards": [],
    "computeUnitsConsumed": 1039,
    "costUnits": 8011
  },
  "blockTime": 1794185405,
  "transactionIndex": 423,
  "version": 1
};

export const tx2Fixture: RawTransaction = {
  "slot": 467122382,
  "transaction": {
    "signatures": [
      "4nyBCZp6jTEzpcbhT2ZZF5hNPN2EXW3jpA6yxQ33ZH7rKbJEUd4DPN4hDTDCNAf43VfryNgrzwPBvt7bT3t1sxK3"
    ],
    "message": {
      "accountKeys": [
        {
          "pubkey": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
          "writable": true,
          "signer": true,
          "source": "transaction"
        },
        {
          "pubkey": "HYFxCTWsKX5PYbK6bYSnT389SjyATThSouZYuFsUCFH",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "ste11681PDwyYiQUUtFNoujLY3tUqThLMY4yKJrxPtj",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "t9zrpGV7mGEio6aEuycbbd7X3RA7SPj3ebdEGLhvyxY",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3LgWptgmK6TCEtJTjeoZc9TCSJZEVJusFxm2u7Qp3Q9x",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4ANUj6kbd4uEtvdhpuK5Sks2JW8jZc1KregbBzj1fqe1",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4rBUXkmcJMMV4J49b43RMvBKNZd4v9wH3zuiefTPwb2Z",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4xbC2iqZqYMgpRfKKgc9Mw1PTdQEQon99uo19jD32YYm",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "51MpVFYL4jcTqvDfhQy6XH66SKtRRz82H24LpU45pSuG",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "56xWNnPRC6b9GRRSteWbmWaHKnjWxPQ6xBmtmXxWtVYg",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6UGCAf6ThAq4yWir4oEhwnpkGcyCiNrymxMR3UwWCoh8",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Bg49Jg1J5bGryFdd6LzG9DQHULHguPB4QoDUK4ECkJtb",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CjbN451Z2TQyq6ENBUrRLJP62rauxspTtkJk2G8U94MR",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CngkYcruCpCad7mkGuKd5TFVpf6JLV6WDgPazqLKkWsn",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Dw8excp69JoAo5gXTp22sjYFiMdbHQhJap3bURt5EvcL",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Fa1con16d3MSwd3SAiwvr2LwgkpE7ot8zntbpuec8HAx",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GXPR7rVgrQP7kN7xvRZFKTrFfBi5iRn8ZcYCY6hP4Gnv",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HRsQrd6EZc5XgVvS3HuDbRtM1zckuf8k9SbPyDnTKzm9",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "J1W5v4dXVn19SxUe1CpASRPF92Di3x34TPfTkw8DV9w6",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "11111111111111111111111111111111",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9F8qfNKUp55L2cCY1a3Ve1oZjGyDfpCArjtkoRQDYJ5",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "So11111111111111111111111111111111111111112",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "SysvarC1ock11111111111111111111111111111111",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "VJSDW6S74YXR4rRR9P4xwhMvLZJQMhrUb8XMFirUsy1",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "2DPAtwB8L12vrMRExbLuyGnC7n2J5LNoZQSejeQGpwkr",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "2TDPJJPV6nvTEqXABxrqno6Uzpipxxvh1zjLN3SMYn69",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3iR3kiHeTqs5Xsh1MytFGsyjkqxMPMCgK9ZPohkk2h8w",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4BdKaxN8G6ka4GYtQQWk4G4dZRUTX2vQH9GcXdBREFUk",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4EX8gqNwfUKxPGpSvtaCgRQWEbgGvnjrybugSjVqRnZ8",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4S94hXz5mjHrPaSkLDzSs6JfXubZjQyDk7RmvQQ3Mt7k",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5vbvnuUcC1utRybkg19eDBgXvucrhBBJLdMyZYUxhVLV",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "7u2NGVEjBijSXtuFPcLAeVYJA3wUGHfHYc3Aa2MUfXs9",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "8fZJJr9rjD4maG9UmMdSsrMHSd2FGbuXgfynWSsascxa",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "8jgYAHyL2ZLVrMYp86jH6UvwoLZEZV2jAD3kzPQRwDx4",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9qhcf4KAr6YHSC7cbmGb6b3m7fUPR84KTpu85HSeZwcA",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9tNyv9tZjF2VuLjp6Lxn6cMRFmHVmunQ5UTHk2w5D76X",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BFrqktrFdE1KwGYHdKTPWfaQJFR4UB4X3B6bqFvZYP8p",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BQVz7fQ1WsQmSTMY3umdPEPPTm1sdcBcX9sP7o6kPRmB",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Bi4rd5FH5bYEN8scZ7wevxNZyNmKHdaBcvewdPFxYdLt",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CKxbekLs3cYHPHnud2rmUvbW1RzXf57HVyUoJSdmdHTn",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CkPFGv2Wv1vwdWjtXioEgb8jhZQfs3eVZez3QCetu7xD",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CmxHqPQHcXvUYNNFagmo6ugJM5r2fYv7g7Lp9qtKEmLz",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "DQeN7dZyQvXKT7YwmgqyuC7AYFkwMoP7RwtucsDEdfYZ",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "FAicXNV5FVqtfbpn4Zccs71XcfGeyxBSGbqLDyDJZjke",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GijFWw4oNyh9ko3FaZforNsi3jk6wDovARpkKahPD4o5",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HSeCG7T2KCTuVAARGXZuxBNZg6pas1EdJdjn7Xyy1ENB",
          "writable": false,
          "signer": false,
          "source": "transaction"
        }
      ],
      "recentBlockhash": "9gcHXnGvRbGmfzCxEq1YiEwUgGffnVMLcPd7YyZRhW3X",
      "instructions": [
        {
          "programId": "6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD",
          "accounts": [
            "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
            "4ANUj6kbd4uEtvdhpuK5Sks2JW8jZc1KregbBzj1fqe1",
            "BFrqktrFdE1KwGYHdKTPWfaQJFR4UB4X3B6bqFvZYP8p",
            "4BdKaxN8G6ka4GYtQQWk4G4dZRUTX2vQH9GcXdBREFUk",
            "9qhcf4KAr6YHSC7cbmGb6b3m7fUPR84KTpu85HSeZwcA",
            "CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o",
            "9F8qfNKUp55L2cCY1a3Ve1oZjGyDfpCArjtkoRQDYJ5",
            "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
            "3iR3kiHeTqs5Xsh1MytFGsyjkqxMPMCgK9ZPohkk2h8w",
            "Bi4rd5FH5bYEN8scZ7wevxNZyNmKHdaBcvewdPFxYdLt",
            "4EX8gqNwfUKxPGpSvtaCgRQWEbgGvnjrybugSjVqRnZ8",
            "FAicXNV5FVqtfbpn4Zccs71XcfGeyxBSGbqLDyDJZjke",
            "CmxHqPQHcXvUYNNFagmo6ugJM5r2fYv7g7Lp9qtKEmLz",
            "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT",
            "8fZJJr9rjD4maG9UmMdSsrMHSd2FGbuXgfynWSsascxa",
            "VJSDW6S74YXR4rRR9P4xwhMvLZJQMhrUb8XMFirUsy1",
            "8jgYAHyL2ZLVrMYp86jH6UvwoLZEZV2jAD3kzPQRwDx4",
            "HSeCG7T2KCTuVAARGXZuxBNZg6pas1EdJdjn7Xyy1ENB",
            "CKxbekLs3cYHPHnud2rmUvbW1RzXf57HVyUoJSdmdHTn",
            "GijFWw4oNyh9ko3FaZforNsi3jk6wDovARpkKahPD4o5",
            "7u2NGVEjBijSXtuFPcLAeVYJA3wUGHfHYc3Aa2MUfXs9",
            "CkPFGv2Wv1vwdWjtXioEgb8jhZQfs3eVZez3QCetu7xD",
            "5vbvnuUcC1utRybkg19eDBgXvucrhBBJLdMyZYUxhVLV",
            "BQVz7fQ1WsQmSTMY3umdPEPPTm1sdcBcX9sP7o6kPRmB",
            "SysvarC1ock11111111111111111111111111111111"
          ],
          "data": "3CYUK91Fed8ovZxTDGheqHsgVdr4jhp4Znee2FEjsUEnjwfhGjy48Zm99rJi9ZN6XTenVVtMVDrM9bdRwUB",
          "stackHeight": 1
        },
        {
          "programId": "6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD",
          "accounts": [
            "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
            "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
            "t9zrpGV7mGEio6aEuycbbd7X3RA7SPj3ebdEGLhvyxY",
            "6UGCAf6ThAq4yWir4oEhwnpkGcyCiNrymxMR3UwWCoh8",
            "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
            "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
            "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
            "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf",
            "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
            "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
            "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
            "DQeN7dZyQvXKT7YwmgqyuC7AYFkwMoP7RwtucsDEdfYZ",
            "4xbC2iqZqYMgpRfKKgc9Mw1PTdQEQon99uo19jD32YYm",
            "t9zrpGV7mGEio6aEuycbbd7X3RA7SPj3ebdEGLhvyxY",
            "6UGCAf6ThAq4yWir4oEhwnpkGcyCiNrymxMR3UwWCoh8",
            "HYFxCTWsKX5PYbK6bYSnT389SjyATThSouZYuFsUCFH",
            "4rBUXkmcJMMV4J49b43RMvBKNZd4v9wH3zuiefTPwb2Z",
            "51MpVFYL4jcTqvDfhQy6XH66SKtRRz82H24LpU45pSuG",
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
            "So11111111111111111111111111111111111111112",
            "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
            "56xWNnPRC6b9GRRSteWbmWaHKnjWxPQ6xBmtmXxWtVYg",
            "HRsQrd6EZc5XgVvS3HuDbRtM1zckuf8k9SbPyDnTKzm9",
            "CngkYcruCpCad7mkGuKd5TFVpf6JLV6WDgPazqLKkWsn",
            "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
            "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh",
            "4S94hXz5mjHrPaSkLDzSs6JfXubZjQyDk7RmvQQ3Mt7k",
            "2TDPJJPV6nvTEqXABxrqno6Uzpipxxvh1zjLN3SMYn69",
            "J1W5v4dXVn19SxUe1CpASRPF92Di3x34TPfTkw8DV9w6",
            "GXPR7rVgrQP7kN7xvRZFKTrFfBi5iRn8ZcYCY6hP4Gnv",
            "6UGCAf6ThAq4yWir4oEhwnpkGcyCiNrymxMR3UwWCoh8",
            "3LgWptgmK6TCEtJTjeoZc9TCSJZEVJusFxm2u7Qp3Q9x",
            "Bg49Jg1J5bGryFdd6LzG9DQHULHguPB4QoDUK4ECkJtb",
            "9tNyv9tZjF2VuLjp6Lxn6cMRFmHVmunQ5UTHk2w5D76X",
            "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "2DPAtwB8L12vrMRExbLuyGnC7n2J5LNoZQSejeQGpwkr",
            "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj",
            "11111111111111111111111111111111",
            "Dw8excp69JoAo5gXTp22sjYFiMdbHQhJap3bURt5EvcL",
            "CjbN451Z2TQyq6ENBUrRLJP62rauxspTtkJk2G8U94MR"
          ],
          "data": "CAKbWRNRozqt6nTjnne9UMCj6fdNRfvJTsKPs96qwzwsxbJAYDyhpqWrXayfMwes7RMoiU71SVEw",
          "stackHeight": 1
        },
        {
          "programId": "6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD",
          "accounts": [
            "J1W5v4dXVn19SxUe1CpASRPF92Di3x34TPfTkw8DV9w6",
            "4ANUj6kbd4uEtvdhpuK5Sks2JW8jZc1KregbBzj1fqe1"
          ],
          "data": "5s4t73NPSHSo",
          "stackHeight": 1
        },
        {
          "program": "system",
          "programId": "11111111111111111111111111111111",
          "parsed": {
            "type": "transfer",
            "info": {
              "destination": "ste11681PDwyYiQUUtFNoujLY3tUqThLMY4yKJrxPtj",
              "lamports": 2010101,
              "source": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG"
            }
          },
          "stackHeight": 1
        },
        {
          "program": "system",
          "programId": "11111111111111111111111111111111",
          "parsed": {
            "type": "transfer",
            "info": {
              "destination": "Fa1con16d3MSwd3SAiwvr2LwgkpE7ot8zntbpuec8HAx",
              "lamports": 2010101,
              "source": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG"
            }
          },
          "stackHeight": 1
        }
      ],
      "transactionConfig": {
        "priorityFee": 760,
        "computeUnitLimit": 164324,
        "loadedAccountsDataSizeLimit": 67108864,
        "heapSize": null
      }
    }
  },
  "meta": {
    "err": {
      "InstructionError": [
        0,
        {
          "Custom": 7
        }
      ]
    },
    "status": {
      "Err": {
        "InstructionError": [
          0,
          {
            "Custom": 7
          }
        ]
      }
    },
    "fee": 5760,
    "preBalances": [
      2032086250,
      141041325680,
      5760273745,
      13781191892,
      1488440,
      655320,
      1559560,
      8493760,
      23423880,
      9956800,
      1559560,
      1539240,
      1539240,
      52669440,
      1539240,
      150332695,
      2157600,
      52669440,
      2829560,
      1,
      0,
      6980116527,
      37580031,
      523015235,
      1864703949081,
      1169280,
      230130698,
      70228638,
      111165408405,
      0,
      490001983573,
      0,
      5445760,
      0,
      611729445627,
      0,
      2534920,
      543311312760,
      0,
      833120,
      0,
      0,
      0,
      0,
      1066800,
      15714160,
      0,
      164943499370,
      171384089353,
      1857389137,
      0,
      103744196238,
      0,
      1066959199735,
      6711053,
      1705201,
      138625828167,
      96274055887,
      138598857743
    ],
    "postBalances": [
      2032080490,
      141041325680,
      5760273745,
      13781191892,
      1488440,
      655320,
      1559560,
      8493760,
      23423880,
      9956800,
      1559560,
      1539240,
      1539240,
      52669440,
      1539240,
      150332695,
      2157600,
      52669440,
      2829560,
      1,
      0,
      6980116527,
      37580031,
      523015235,
      1864703949081,
      1169280,
      230130698,
      70228638,
      111165408405,
      0,
      490001983573,
      0,
      5445760,
      0,
      611729445627,
      0,
      2534920,
      543311312760,
      0,
      833120,
      0,
      0,
      0,
      0,
      1066800,
      15714160,
      0,
      164943499370,
      171384089353,
      1857389137,
      0,
      103744196238,
      0,
      1066959199735,
      6711053,
      1705201,
      138625828167,
      96274055887,
      138598857743
    ],
    "innerInstructions": [],
    "logMessages": [
      "Program 6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD invoke [1]",
      "Program 6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD consumed 853 of 164324 compute units",
      "Program 6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD failed: custom program error: 0x7"
    ],
    "preTokenBalances": [
      {
        "accountIndex": 1,
        "mint": "So11111111111111111111111111111111111111112",
        "uiTokenAmount": {
          "uiAmount": 141.03983724,
          "decimals": 9,
          "amount": "141039837240",
          "uiAmountString": "141.03983724"
        },
        "owner": "4xbC2iqZqYMgpRfKKgc9Mw1PTdQEQon99uo19jD32YYm",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      },
      {
        "accountIndex": 3,
        "mint": "So11111111111111111111111111111111111111112",
        "uiTokenAmount": {
          "uiAmount": 13.779703452,
          "decimals": 9,
          "amount": "13779703452",
          "uiAmountString": "13.779703452"
        },
        "owner": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      },
      {
        "accountIndex": 4,
        "mint": "9tNyv9tZjF2VuLjp6Lxn6cMRFmHVmunQ5UTHk2w5D76X",
        "uiTokenAmount": {
          "uiAmount": 741320165.080939,
          "decimals": 6,
          "amount": "741320165080939",
          "uiAmountString": "741320165.080939"
        },
        "owner": "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      },
      {
        "accountIndex": 6,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 11.313784,
          "decimals": 6,
          "amount": "11313784",
          "uiAmountString": "11.313784"
        },
        "owner": "4xbC2iqZqYMgpRfKKgc9Mw1PTdQEQon99uo19jD32YYm",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 10,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 11,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 19.486634,
          "decimals": 6,
          "amount": "19486634",
          "uiAmountString": "19.486634"
        },
        "owner": "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 12,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 0.044922,
          "decimals": 6,
          "amount": "44922",
          "uiAmountString": "0.044922"
        },
        "owner": "9sHpTfmVpCfP2zexRNK6j38NBchMv1RWpdXPK5NEcZan",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 14,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 0.179798,
          "decimals": 6,
          "amount": "179798",
          "uiAmountString": "0.179798"
        },
        "owner": "56XVRVAsgWv6ADaxzoNnbL38LMoWKM5WiSAhrAWUbd2p",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 16,
        "mint": "9tNyv9tZjF2VuLjp6Lxn6cMRFmHVmunQ5UTHk2w5D76X",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      }
    ],
    "postTokenBalances": [
      {
        "accountIndex": 1,
        "mint": "So11111111111111111111111111111111111111112",
        "uiTokenAmount": {
          "uiAmount": 141.03983724,
          "decimals": 9,
          "amount": "141039837240",
          "uiAmountString": "141.03983724"
        },
        "owner": "4xbC2iqZqYMgpRfKKgc9Mw1PTdQEQon99uo19jD32YYm",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      },
      {
        "accountIndex": 3,
        "mint": "So11111111111111111111111111111111111111112",
        "uiTokenAmount": {
          "uiAmount": 13.779703452,
          "decimals": 9,
          "amount": "13779703452",
          "uiAmountString": "13.779703452"
        },
        "owner": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      },
      {
        "accountIndex": 4,
        "mint": "9tNyv9tZjF2VuLjp6Lxn6cMRFmHVmunQ5UTHk2w5D76X",
        "uiTokenAmount": {
          "uiAmount": 741320165.080939,
          "decimals": 6,
          "amount": "741320165080939",
          "uiAmountString": "741320165.080939"
        },
        "owner": "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      },
      {
        "accountIndex": 6,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 11.313784,
          "decimals": 6,
          "amount": "11313784",
          "uiAmountString": "11.313784"
        },
        "owner": "4xbC2iqZqYMgpRfKKgc9Mw1PTdQEQon99uo19jD32YYm",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 10,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 11,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 19.486634,
          "decimals": 6,
          "amount": "19486634",
          "uiAmountString": "19.486634"
        },
        "owner": "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 12,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 0.044922,
          "decimals": 6,
          "amount": "44922",
          "uiAmountString": "0.044922"
        },
        "owner": "9sHpTfmVpCfP2zexRNK6j38NBchMv1RWpdXPK5NEcZan",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 14,
        "mint": "AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8",
        "uiTokenAmount": {
          "uiAmount": 0.179798,
          "decimals": 6,
          "amount": "179798",
          "uiAmountString": "0.179798"
        },
        "owner": "56XVRVAsgWv6ADaxzoNnbL38LMoWKM5WiSAhrAWUbd2p",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 16,
        "mint": "9tNyv9tZjF2VuLjp6Lxn6cMRFmHVmunQ5UTHk2w5D76X",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "FKj74Cpbyvsbn7pwK6Q95nQ2FPPbwu1sij99nJYVXioG",
        "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
      }
    ],
    "rewards": [],
    "computeUnitsConsumed": 853,
    "costUnits": 9470
  },
  "blockTime": 1794185405,
  "transactionIndex": 316,
  "version": 1
};

export const tx3Fixture: RawTransaction = {
  "slot": 467122382,
  "transaction": {
    "signatures": [
      "x5xwttHpgyYyRNDPj8K7sdcNvQVNGVXXRNaA876pCY5PBetMppwXYoppXwMsYD5JH5Jazds53zg4ros4mtf2G5a"
    ],
    "message": {
      "accountKeys": [
        {
          "pubkey": "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u",
          "writable": true,
          "signer": true,
          "source": "transaction"
        },
        {
          "pubkey": "AE9rv2RvKc6QZqRBSz2nexAaew4EN4YQxxMmb9xxTjE",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3yrQkhcY8E7eHi7euzmpizSsvR9BY7ZpqxBo4qNaZh7z",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5VCRhFx1DU2d4GYj9jBFhFhRZaCmAsiA6sj4Qygf6Dqe",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "66wPAM4dyvS9B8EtvYHitbxNXhXLsHbq4T5sUFUYLS6V",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "AEAuUw8GDzLDersmZxvAtVTGqKYCpyu3DmWqvXRxCzg6",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BFpha1jLpWs42S9n4iazQfSNrq59aLqkgYj7BLPHrVmV",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BKtwu1QcRYqSzAQqQewy74pSR1iD1FsPapW23poA36XJ",
          "writable": true,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "11111111111111111111111111111111",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Dih4jRToXGp9tHfunhHJ3oKoH5iqsVQFg6UUsKRe4AQ",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "PUMPRLSwFoD9Sf1S4mMHKGTQtddLHif3oSqB5F1scdS",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "VJSDW6S74YXR4rRR9P4xwhMvLZJQMhrUb8XMFirUsy1",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "27ZoGwz9gJD21qUQv7RGZYMcJA29RHSdQDy524gUveWv",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "2cyhXkDU8h59UmCimUJW1uPk8oHsZoyUbyB7XuVEmXry",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3QLoc6HrdcduaT5UkKeEanLn14m6wmhpNjFVzqhBT7fi",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "3YWy1QcdTLUNbJk8jPiUckgBY6QTnxRskuXtyQhbWUB6",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "57nfK3VMFY1zEsXmFRphgPpjaPhnLu8xZfWA1ZTqdCAb",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5BRQLKTdag6HZKpGvU4XyseMJhWwdtL7KBZw7g7t3yMK",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5fwjd3HE2oEMwK2QqEPNqvQUhXWso2h4AdN48cnBZwxr",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5hAgYC8TJCcEZV7LTXAzkTrm7YL29YXyQQJPCNrG84zM",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "5m1GCXJqvYv9wC5qf8njetG39pBwCSTb11XwY3sQkW7a",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "6nJnkchpyL6NCk9HZHEAoRjiWozRpzPLN6XhsRD7nhro",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "9q5ffPQQVUfi5eSrFojovCMzKXMRAQ9N6228sZBdKt1o",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BAr5csYtpWoNpwhUjixX7ZPHXkUciFZzjBp9uNxZXJPh",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BChQ2faoNxhvK8Qvp2ZWAAaWLk77hfDk4GbLx4SVa3DR",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BSWCEmX6W6qPkgMKaDFyBU3xBgqc7jU7979qgUhZmafa",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Bi4rd5FH5bYEN8scZ7wevxNZyNmKHdaBcvewdPFxYdLt",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "BsvjGudtAhqR5YyiZ129KwQK2tugm6u78XvgULAJpTic",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CupXSk5HZ59UzsWYPRpa2YXf2UHjZXK5BhFFJ4YN9pas",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "DfMxre4cKmvogbLrPigxmibVTTQDuzjdXojWzjCXXhzj",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Dfjfb8gMyP9VLuYb7dso1nsQQm8rA9iZ8aGjH3BCNqT2",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "DhpyNWkdxFh3DRPsBrwRwrK3TYC5t7Q4arnSvf3t84HY",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "DrJ1k3BixnMdsCSZ4cVzkTubVYid8tGp2oP8hmjRxqGn",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GijFWw4oNyh9ko3FaZforNsi3jk6wDovARpkKahPD4o5",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "GnUr1mWzkWvSUkRPTc4ikwzuf8L5AENSuqngLPwczezz",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HbqQWFgXJ2oNA7YcPQdhA1a6QARDrJ79tFHwkbdtN7J8",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "HmEq4iSBBTJ6WErhCPiL38zMepfBmz1ZuxC8TXDsjTb4",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "Hw5UKBU5k3YudnGwaykj5E8cYUidNMPuEewRRar5Xoc7",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "J4dT1gw11XXMe41uY9uzFxjLtRg3rtexRjEKyYzSn8NE",
          "writable": false,
          "signer": false,
          "source": "transaction"
        },
        {
          "pubkey": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
          "writable": false,
          "signer": false,
          "source": "transaction"
        }
      ],
      "recentBlockhash": "EmLxMk9t3J2ZDw2LhbuMNtxDdvisgPprWYDiTS1c1mdc",
      "instructions": [
        {
          "program": "system",
          "programId": "11111111111111111111111111111111",
          "parsed": {
            "type": "transfer",
            "info": {
              "destination": "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT",
              "lamports": 1475644,
              "source": "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u"
            }
          },
          "stackHeight": 1
        },
        {
          "programId": "DhpyNWkdxFh3DRPsBrwRwrK3TYC5t7Q4arnSvf3t84HY",
          "accounts": [
            "AE9rv2RvKc6QZqRBSz2nexAaew4EN4YQxxMmb9xxTjE",
            "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
            "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
            "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
            "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
            "BFpha1jLpWs42S9n4iazQfSNrq59aLqkgYj7BLPHrVmV",
            "AEAuUw8GDzLDersmZxvAtVTGqKYCpyu3DmWqvXRxCzg6",
            "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u",
            "66wPAM4dyvS9B8EtvYHitbxNXhXLsHbq4T5sUFUYLS6V",
            "3yrQkhcY8E7eHi7euzmpizSsvR9BY7ZpqxBo4qNaZh7z",
            "BKtwu1QcRYqSzAQqQewy74pSR1iD1FsPapW23poA36XJ",
            "8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt",
            "5VCRhFx1DU2d4GYj9jBFhFhRZaCmAsiA6sj4Qygf6Dqe",
            "11111111111111111111111111111111",
            "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1",
            "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
            "3YWy1QcdTLUNbJk8jPiUckgBY6QTnxRskuXtyQhbWUB6",
            "57nfK3VMFY1zEsXmFRphgPpjaPhnLu8xZfWA1ZTqdCAb",
            "3QLoc6HrdcduaT5UkKeEanLn14m6wmhpNjFVzqhBT7fi",
            "Dih4jRToXGp9tHfunhHJ3oKoH5iqsVQFg6UUsKRe4AQ",
            "9q5ffPQQVUfi5eSrFojovCMzKXMRAQ9N6228sZBdKt1o",
            "GnUr1mWzkWvSUkRPTc4ikwzuf8L5AENSuqngLPwczezz",
            "HmEq4iSBBTJ6WErhCPiL38zMepfBmz1ZuxC8TXDsjTb4",
            "CupXSk5HZ59UzsWYPRpa2YXf2UHjZXK5BhFFJ4YN9pas",
            "BChQ2faoNxhvK8Qvp2ZWAAaWLk77hfDk4GbLx4SVa3DR",
            "27ZoGwz9gJD21qUQv7RGZYMcJA29RHSdQDy524gUveWv",
            "HbqQWFgXJ2oNA7YcPQdhA1a6QARDrJ79tFHwkbdtN7J8",
            "5fwjd3HE2oEMwK2QqEPNqvQUhXWso2h4AdN48cnBZwxr",
            "Dfjfb8gMyP9VLuYb7dso1nsQQm8rA9iZ8aGjH3BCNqT2",
            "BSWCEmX6W6qPkgMKaDFyBU3xBgqc7jU7979qgUhZmafa",
            "DrJ1k3BixnMdsCSZ4cVzkTubVYid8tGp2oP8hmjRxqGn",
            "5BRQLKTdag6HZKpGvU4XyseMJhWwdtL7KBZw7g7t3yMK",
            "5m1GCXJqvYv9wC5qf8njetG39pBwCSTb11XwY3sQkW7a",
            "BAr5csYtpWoNpwhUjixX7ZPHXkUciFZzjBp9uNxZXJPh",
            "Bi4rd5FH5bYEN8scZ7wevxNZyNmKHdaBcvewdPFxYdLt",
            "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
            "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT",
            "CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o",
            "GijFWw4oNyh9ko3FaZforNsi3jk6wDovARpkKahPD4o5",
            "PUMPRLSwFoD9Sf1S4mMHKGTQtddLHif3oSqB5F1scdS",
            "J4dT1gw11XXMe41uY9uzFxjLtRg3rtexRjEKyYzSn8NE",
            "Hw5UKBU5k3YudnGwaykj5E8cYUidNMPuEewRRar5Xoc7",
            "2cyhXkDU8h59UmCimUJW1uPk8oHsZoyUbyB7XuVEmXry",
            "6nJnkchpyL6NCk9HZHEAoRjiWozRpzPLN6XhsRD7nhro",
            "VJSDW6S74YXR4rRR9P4xwhMvLZJQMhrUb8XMFirUsy1",
            "DfMxre4cKmvogbLrPigxmibVTTQDuzjdXojWzjCXXhzj",
            "5hAgYC8TJCcEZV7LTXAzkTrm7YL29YXyQQJPCNrG84zM",
            "BsvjGudtAhqR5YyiZ129KwQK2tugm6u78XvgULAJpTic"
          ],
          "data": "Vhafnv7g3BzgQ",
          "stackHeight": 1
        }
      ],
      "transactionConfig": {
        "priorityFee": 12,
        "computeUnitLimit": 82622,
        "loadedAccountsDataSizeLimit": 67108864,
        "heapSize": null
      }
    }
  },
  "meta": {
    "err": {
      "InstructionError": [
        1,
        {
          "Custom": 13
        }
      ]
    },
    "status": {
      "Err": {
        "InstructionError": [
          1,
          {
            "Custom": 13
          }
        ]
      }
    },
    "fee": 5012,
    "preBalances": [
      20211928149,
      3149600,
      3807151807,
      1559560,
      1944231,
      1513840,
      1493520,
      1559560,
      1513840,
      1468217023,
      1,
      9910912471,
      0,
      8902265158,
      70228638,
      111165408405,
      647086478,
      490001983573,
      0,
      16950517458,
      0,
      0,
      543311312760,
      4089842911,
      0,
      0,
      0,
      173556839050,
      213702312151,
      27558459747,
      37292293,
      0,
      42897974573,
      0,
      0,
      171384089353,
      33462658411,
      168261611,
      0,
      1066959199735,
      421085174551,
      0,
      1141440,
      0,
      96274055887,
      0,
      0,
      0,
      75278903347,
      23677554999,
      2783840
    ],
    "postBalances": [
      20211923137,
      3149600,
      3807151807,
      1559560,
      1944231,
      1513840,
      1493520,
      1559560,
      1513840,
      1468217023,
      1,
      9910912471,
      0,
      8902265158,
      70228638,
      111165408405,
      647086478,
      490001983573,
      0,
      16950517458,
      0,
      0,
      543311312760,
      4089842911,
      0,
      0,
      0,
      173556839050,
      213702312151,
      27558459747,
      37292293,
      0,
      42897974573,
      0,
      0,
      171384089353,
      33462658411,
      168261611,
      0,
      1066959199735,
      421085174551,
      0,
      1141440,
      0,
      96274055887,
      0,
      0,
      0,
      75278903347,
      23677554999,
      2783840
    ],
    "innerInstructions": [],
    "logMessages": [
      "Program 11111111111111111111111111111111 invoke [1]",
      "Program 11111111111111111111111111111111 success",
      "Program DhpyNWkdxFh3DRPsBrwRwrK3TYC5t7Q4arnSvf3t84HY invoke [1]",
      "Program DhpyNWkdxFh3DRPsBrwRwrK3TYC5t7Q4arnSvf3t84HY consumed 7295 of 82472 compute units",
      "Program DhpyNWkdxFh3DRPsBrwRwrK3TYC5t7Q4arnSvf3t84HY failed: custom program error: 0xd"
    ],
    "preTokenBalances": [
      {
        "accountIndex": 3,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 15.84895309,
          "decimals": 8,
          "amount": "1584895309",
          "uiAmountString": "15.84895309"
        },
        "owner": "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 4,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 0.00134936,
          "decimals": 8,
          "amount": "134936",
          "uiAmountString": "0.00134936"
        },
        "owner": "3BpXnfJaUTiwXnJNe7Ej1rcbzqTTQUvLShZaWazebsVR",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 5,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 7,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 5.64485777,
          "decimals": 8,
          "amount": "564485777",
          "uiAmountString": "5.64485777"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 8,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": 608271678.653655,
          "decimals": 6,
          "amount": "608271678653655",
          "uiAmountString": "608271678.653655"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      }
    ],
    "postTokenBalances": [
      {
        "accountIndex": 3,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 15.84895309,
          "decimals": 8,
          "amount": "1584895309",
          "uiAmountString": "15.84895309"
        },
        "owner": "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 4,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 0.00134936,
          "decimals": 8,
          "amount": "134936",
          "uiAmountString": "0.00134936"
        },
        "owner": "3BpXnfJaUTiwXnJNe7Ej1rcbzqTTQUvLShZaWazebsVR",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 5,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": null,
          "decimals": 6,
          "amount": "0",
          "uiAmountString": "0"
        },
        "owner": "BuekUk3YMmm7Agnb4ni1qMCmShVpeBTdQZYNyihyzr7u",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 7,
        "mint": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
        "uiTokenAmount": {
          "uiAmount": 5.64485777,
          "decimals": 8,
          "amount": "564485777",
          "uiAmountString": "5.64485777"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      },
      {
        "accountIndex": 8,
        "mint": "J5CG6LDbUThkVXFAwN7Nd457hKPNqLKRxKQNiTQdpump",
        "uiTokenAmount": {
          "uiAmount": 608271678.653655,
          "decimals": 6,
          "amount": "608271678653655",
          "uiAmountString": "608271678.653655"
        },
        "owner": "8UhS84XvzD49ZFD9Ja2YsdSDcHEDZ9SAg6u3HdRVGj3F",
        "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      }
    ],
    "rewards": [],
    "computeUnitsConsumed": 7445,
    "costUnits": 14098
  },
  "blockTime": 1794185405,
  "transactionIndex": 310,
  "version": 1
};

export const tx1SignatureInfo: SignatureInfo = {
  signature: TX1_SIGNATURE,
  slot: tx1Fixture.slot,
  blockTime: tx1Fixture.blockTime,
  err: tx1Fixture.meta?.err,
};

export const tx2SignatureInfo: SignatureInfo = {
  signature: TX2_SIGNATURE,
  slot: tx2Fixture.slot,
  blockTime: tx2Fixture.blockTime,
  err: tx2Fixture.meta?.err,
};

export const tx3SignatureInfo: SignatureInfo = {
  signature: TX3_SIGNATURE,
  slot: tx3Fixture.slot,
  blockTime: tx3Fixture.blockTime,
  err: tx3Fixture.meta?.err,
};
